import { AgentEvents, type AgentEvent, type AnyListener } from "./events.js"
import {
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_TIMEOUT_MS,
  estimateTokens,
  resolveApproval,
  validateWith,
  type GuardOptions,
} from "./guards.js"
import { executeTool, stringify, toToolSpec, type ToolDefinition } from "./tool.js"
import { correctionMessage, structuredInstructions, type StructuredSchema, validateStructured } from "./structured.js"
import { createPlan, planMessage, replan, type PlannerOptions } from "./planner.js"
import { Tracer } from "./trace.js"
import { PermissionPolicy } from "./permissions.js"
import { mergeSkillTools, renderSkills, type Skill } from "./skills.js"
import {
  addUsage,
  emptyUsage,
  makeId,
  type Memory,
  type Message,
  type Provider,
  type RunResult,
  type RunStatus,
  type ToolCall,
  type Usage,
} from "./types.js"

export interface AgentOptions extends GuardOptions {
  name?: string
  instructions?: string
  model: Provider
  tools?: readonly ToolDefinition[]
  memory?: Memory
  /** Shared blackboard for swarms. The agent sees a JSON snapshot each run. */
  context?: Record<string, unknown> | SharedContext
  onEvent?: AnyListener
  /** Draft a plan first and replan when a tool fails. */
  planner?: boolean | PlannerOptions
  permissions?: PermissionPolicy
  skills?: readonly Skill[]
}

export interface RunOptions<T = unknown> extends GuardOptions {
  memory?: Memory
  signal?: AbortSignal
  context?: Record<string, unknown> | SharedContext
  onEvent?: AnyListener
  planner?: boolean | PlannerOptions
  permissions?: PermissionPolicy
  tracer?: Tracer
  /** Structured output validation arrives in structured.ts; accepted here for the public API. */
  schema?: StructuredSchema<T>
  structuredRetries?: number
}

export interface SharedContext {
  get(key: string): unknown
  set(key: string, value: unknown): void
  all(): Record<string, unknown>
}

export class Context implements SharedContext {
  private readonly values: Record<string, unknown>

  constructor(initial: Record<string, unknown> = {}) {
    this.values = { ...initial }
  }

  get(key: string): unknown {
    return this.values[key]
  }

  set(key: string, value: unknown): void {
    this.values[key] = value
  }

  all(): Record<string, unknown> {
    return { ...this.values }
  }
}

type Input = string | Message | readonly Message[] | Record<string, unknown>

interface RunState {
  messages: Message[]
  steps: number
  toolCalls: number
  usage: Usage
  duplicates: Map<string, number>
  tracer: Tracer
  emit: (event: AgentEvent) => void
  signal?: AbortSignal
  deadline: number
  memory?: Memory
  context?: SharedContext
  planner?: PlannerOptions
  plan?: string[]
  replans: number
  needsReplan?: string
}

export class Agent {
  readonly name: string
  readonly instructions: string
  readonly model: Provider
  readonly tools: readonly ToolDefinition[]
  readonly memory?: Memory
  readonly context?: SharedContext
  readonly events = new AgentEvents()

  private readonly options: AgentOptions

  constructor(options: AgentOptions) {
    if (!options.model) throw new Error("Agent requires a model provider")
    this.options = options
    this.name = options.name?.trim() || "agent"
    this.instructions = options.instructions ?? ""
    this.model = options.model
    this.tools = mergeSkillTools(options.skills ?? [], options.tools ?? [])
    this.memory = options.memory
    this.context = normalizeContext(options.context)
    if (options.onEvent) this.events.on("*", options.onEvent)
  }

  on<T extends AgentEvent["type"]>(type: T, listener: (event: Extract<AgentEvent, { type: T }>) => void): () => void {
    return this.events.on(type, listener)
  }

  onAny(listener: AnyListener): () => void {
    return this.events.on("*", listener)
  }

  async run<T = string>(input: Input, options: RunOptions<T> = {}): Promise<RunResult<T>> {
    const tracer = options.tracer ?? new Tracer()
    const emit = (event: AgentEvent) => {
      this.events.emit(event)
      options.onEvent?.(event)
      if (event.type !== "done") tracer.record(event.type, event, "step" in event ? event.step : undefined)
    }
    const state: RunState = {
      messages: [],
      steps: 0,
      toolCalls: 0,
      usage: emptyUsage(),
      duplicates: new Map(),
      tracer,
      emit,
      signal: options.signal,
      deadline: Date.now() + (options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      memory: options.memory ?? this.memory,
      context: normalizeContext(options.context ?? this.context),
      planner: normalizePlanner(options.planner ?? this.options.planner),
      replans: 0,
    }

    const inputMessages = normalizeInput(input)
    const history = state.memory ? await state.memory.get() : []
    const system = this.systemMessage(state.context)
    if (options.schema) system.push({ role: "system", content: structuredInstructions(options.schema) })
    state.messages = [...system, ...history, ...inputMessages]
    if (state.memory) for (const message of inputMessages) await state.memory.add(message)

    if (state.planner) {
      try {
        const plan = await createPlan({
          model: state.planner.model ?? this.model,
          input: inputText(inputMessages),
          context: state.context?.all(),
          instructions: state.planner.instructions,
          signal: state.signal,
        })
        if (plan) {
          state.plan = plan.steps
          state.messages.push(planMessage(plan))
          tracer.record("plan", plan)
        }
      } catch (error) {
        emit({ type: "error", message: `planner failed: ${errorMessage(error)}`, fatal: false, agent: this.name })
      }
    }

    const inputProblem = await validateWith(options.inputValidator ?? this.options.inputValidator, state.messages)
    if (inputProblem) return this.finish(state, "error", "", `input validation failed: ${inputProblem}`)

    const maxSteps = options.maxSteps ?? this.options.maxSteps ?? DEFAULT_MAX_STEPS
    const maxToolCalls = options.maxToolCalls ?? this.options.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS
    const maxCostTokens = options.maxCostTokens ?? this.options.maxCostTokens
    const approval = resolveApproval(options.requireApproval ?? this.options.requireApproval)
    const permissionPolicy = options.permissions ?? this.options.permissions
    const outputValidator = options.outputValidator ?? this.options.outputValidator
    const schema = options.schema
    const structuredRetries = options.structuredRetries ?? 2
    let schemaFailures = 0

    for (let step = 1; step <= maxSteps; step++) {
      if (state.signal?.aborted) return this.finish(state, "aborted", "", "run aborted")
      if (Date.now() > state.deadline) return this.finish(state, "timeout", "", "run timeout")
      if (maxCostTokens !== undefined && state.usage.totalTokens >= maxCostTokens)
        return this.finish(state, "max_steps", "", `token budget reached (${state.usage.totalTokens})`)

      state.steps = step
      emit({ type: "step", step, agent: this.name })

      let response
      try {
        response = await this.callModel(state, step)
      } catch (error) {
        const message = errorMessage(error)
        if (state.signal?.aborted || (error as { name?: string }).name === "AbortError")
          return this.finish(state, "aborted", "", "run aborted")
        if ((error as { name?: string }).name === "TimeoutError") return this.finish(state, "timeout", "", message)
        emit({ type: "error", step, message, fatal: true, agent: this.name })
        return this.finish(state, "error", "", message)
      }

      addUsage(state.usage, response.usage)
      if (!response.usage)
        state.usage.totalTokens += estimateTokens(response.text ?? "") + estimateTokens(joinTexts(state.messages))
      if (maxCostTokens !== undefined && state.usage.totalTokens >= maxCostTokens)
        return this.finish(state, "max_steps", response.text ?? "", `token budget reached (${state.usage.totalTokens})`)

      const text = response.text ?? ""
      if (text.trim()) emit({ type: "message", step, role: "assistant", text, agent: this.name })

      const calls = response.toolCalls ?? []
      if (calls.length) {
        state.messages.push({ role: "assistant", content: text, toolCalls: calls })
        for (const rawCall of calls) {
          if (state.signal?.aborted) return this.finish(state, "aborted", "", "run aborted")
          if (Date.now() > state.deadline) return this.finish(state, "timeout", "", "run timeout")
          if (state.toolCalls >= maxToolCalls)
            return this.finish(state, "max_steps", text, `maximum tool calls reached (${maxToolCalls})`)

          const call = normalizeCall(rawCall)
          state.toolCalls += 1
          const key = `${call.name}:${stableStringify(call.input)}`
          const seen = state.duplicates.get(key) ?? 0
          if (seen >= 1) {
            const repeated = `Repeated identical tool call to "${call.name}" detected. Change the input or finish with a final answer.`
            state.messages.push({ role: "tool", content: repeated, toolCallId: call.id, name: call.name })
            emit({ type: "tool_result", step, call, ok: false, observation: repeated, durationMs: 0, agent: this.name })
            if (seen >= 2) return this.finish(state, "error", text, repeated)
            state.duplicates.set(key, seen + 1)
            continue
          }
          state.duplicates.set(key, 1)

          emit({ type: "tool_call", step, call, agent: this.name })
          const started = Date.now()
          const tool = this.tools.find((item) => item.name === call.name)
          if (!tool) {
            const observation = `Error: No tool named "${call.name}" is currently available. Please use a tool from the available tool list.`
            state.messages.push({ role: "tool", content: observation, toolCallId: call.id, name: call.name })
            emit({ type: "tool_result", step, call, ok: false, observation, durationMs: 0, agent: this.name })
            continue
          }

          const permissionAction = tool.permissions?.action ?? tool.name
          const permissionResource =
            typeof tool.permissions?.resource === "function"
              ? tool.permissions.resource(call.input)
              : tool.permissions?.resource
          const effect = permissionPolicy?.check({ action: permissionAction, resource: permissionResource })
          if (effect === "deny") {
            const observation = `Tool "${call.name}" was denied by the permission policy. Do not retry without changing the request.`
            state.messages.push({ role: "tool", content: observation, toolCallId: call.id, name: call.name })
            emit({
              type: "tool_result",
              step,
              call,
              ok: false,
              observation,
              durationMs: Date.now() - started,
              agent: this.name,
            })
            continue
          }

          let needsApproval = effect === "ask"
          if (approval) {
            let decision: boolean | undefined
            try {
              decision = await approval({ tool: call.name, input: call.input, agent: this })
            } catch (error) {
              decision = false
              emit({ type: "error", step, message: errorMessage(error), fatal: false, agent: this.name })
            }
            if (decision === false) {
              const observation = `Tool "${call.name}" was denied by the approval hook. Do not retry without changing the request.`
              state.messages.push({ role: "tool", content: observation, toolCallId: call.id, name: call.name })
              emit({
                type: "tool_result",
                step,
                call,
                ok: false,
                observation,
                durationMs: Date.now() - started,
                agent: this.name,
              })
              continue
            }
            if (decision === true) needsApproval = false
          }
          if (needsApproval) {
            const observation = `Tool "${call.name}" requires approval, but no approval hook approved it.`
            state.messages.push({ role: "tool", content: observation, toolCallId: call.id, name: call.name })
            emit({
              type: "tool_result",
              step,
              call,
              ok: false,
              observation,
              durationMs: Date.now() - started,
              agent: this.name,
            })
            continue
          }

          const result = await executeTool(tool, call.input, {
            agent: this,
            runId: makeId("run"),
            signal: state.signal,
            context: state.context?.all(),
            shared: state.context,
          })
          if (!result.ok) state.needsReplan = result.error ?? result.observation

          const handoffTarget = (tool as ToolDefinition & { handoffTarget?: string }).handoffTarget
          if (handoffTarget && result.ok && isHandoff(result.output)) {
            const target = tool.metadata?.handoffAgent as
              { run?: (input: string, options?: RunOptions) => Promise<RunResult> } | undefined
            if (target?.run) {
              emit({
                type: "tool_result",
                step,
                call,
                ok: true,
                observation: `Handed off to ${handoffTarget}.`,
                durationMs: Date.now() - started,
                agent: this.name,
              })
              const task = result.output.task ?? inputText(inputMessages)
              const targetResult = await target.run(task, {
                context: state.context,
                signal: state.signal,
                timeoutMs: Math.max(1, state.deadline - Date.now()),
              })
              addUsage(state.usage, targetResult.usage)
              const merged: RunResult = {
                ...targetResult,
                steps: state.steps + targetResult.steps,
                toolCalls: state.toolCalls + targetResult.toolCalls,
                usage: state.usage,
                trace: [...state.tracer.get(), ...targetResult.trace],
              }
              if (state.memory) await state.memory.add({ role: "assistant", content: String(targetResult.output) })
              state.emit({ type: "done", result: merged, agent: this.name })
              return merged as RunResult<T>
            }
          }

          state.messages.push({ role: "tool", content: result.observation, toolCallId: call.id, name: call.name })
          emit({
            type: "tool_result",
            step,
            call,
            ok: result.ok,
            observation: result.observation,
            durationMs: Date.now() - started,
            agent: this.name,
          })
        }

        if (state.planner && state.needsReplan && (state.plan?.length ?? 0) > 0) {
          const maxReplans = state.planner.maxReplans ?? 2
          if (state.replans < maxReplans) {
            try {
              const repaired = await replan({
                model: state.planner.model ?? this.model,
                input: inputText(inputMessages),
                plan: state.plan ?? [],
                error: state.needsReplan,
                context: state.context?.all(),
                signal: state.signal,
              })
              if (repaired) {
                state.plan = repaired.steps
                state.replans += 1
                state.messages.push(planMessage(repaired))
                tracer.record("replan", repaired)
              }
            } catch (error) {
              emit({
                type: "error",
                step,
                message: `replanner failed: ${errorMessage(error)}`,
                fatal: false,
                agent: this.name,
              })
            }
          }
          state.needsReplan = undefined
        }
        continue
      }

      if (!text.trim()) {
        const message = "model returned neither text nor tool calls"
        emit({ type: "error", step, message, fatal: true, agent: this.name })
        return this.finish(state, "error", "", message)
      }

      if (schema) {
        const checked = await validateStructured(schema, text)
        if (!checked.ok) {
          schemaFailures += 1
          const issues = checked.issues
          emit({
            type: "error",
            step,
            message: `structured output invalid: ${issues.join("; ")}`,
            fatal: schemaFailures > structuredRetries,
            agent: this.name,
          })
          if (schemaFailures > structuredRetries)
            return this.finish(state, "error", text as T, `structured output invalid: ${issues.join("; ")}`)
          state.messages.push(
            { role: "assistant", content: text },
            { role: "user", content: correctionMessage(issues) },
          )
          continue
        }
        if (state.memory) await state.memory.add({ role: "assistant", content: text })
        return this.finish(state, "done", checked.value as T)
      }

      const outputProblem = await validateWith(outputValidator, text)
      if (outputProblem) {
        emit({
          type: "error",
          step,
          message: `output validation failed: ${outputProblem}`,
          fatal: true,
          agent: this.name,
        })
        return this.finish(state, "error", text as T, `output validation failed: ${outputProblem}`)
      }

      if (state.memory) await state.memory.add({ role: "assistant", content: text })
      return this.finish(state, "done", text as T)
    }

    return this.finish(state, "max_steps", "", `maximum steps reached (${maxSteps})`)
  }

  /** Yields every run event, ending with the `done` event. */
  async *stream<T = string>(input: Input, options: RunOptions<T> = {}): AsyncGenerator<AgentEvent, RunResult<T>> {
    const queue: AgentEvent[] = []
    let wake: (() => void) | undefined
    let finished = false
    let result: RunResult<T> | undefined
    const listener = (event: AgentEvent) => {
      queue.push(event)
      wake?.()
    }
    const off = this.events.on("*", listener)
    const task = this.run<T>(input, options)
      .then((value) => {
        result = value
        return value
      })
      .finally(() => {
        finished = true
        wake?.()
      })

    try {
      while (!finished || queue.length) {
        const event = queue.shift()
        if (event) {
          yield event
          continue
        }
        await new Promise<void>((resolve) => {
          wake = () => {
            wake = undefined
            resolve()
          }
        })
      }
      return result ?? (await task)
    } finally {
      off()
      await task.catch(() => undefined)
    }
  }

  private systemMessage(context: SharedContext | undefined): Message[] {
    const blocks: string[] = []
    if (this.instructions) blocks.push(this.instructions)
    const skills = renderSkills(this.options.skills ?? [])
    if (skills) blocks.push(skills)
    if (context && Object.keys(context.all()).length)
      blocks.push(`Shared context (JSON):\n${JSON.stringify(context.all(), null, 2)}`)
    if (!blocks.length) return []
    return [{ role: "system", content: blocks.join("\n\n") }]
  }

  private async callModel(state: RunState, step: number) {
    const remaining = state.deadline - Date.now()
    if (remaining <= 0) throw timeoutError("run timeout")
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeoutError(`model call timed out after ${remaining}ms`)), remaining)
    })
    try {
      return await Promise.race([
        this.model.generate({
          messages: state.messages,
          tools: this.tools.map(toToolSpec),
          config: { maxSteps: this.options.maxSteps, step },
          signal: state.signal,
        }),
        timeout,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private finish(state: RunState, status: RunStatus, output: any, error?: string): RunResult<any> {
    const result: RunResult<any> = {
      output,
      steps: state.steps,
      toolCalls: state.toolCalls,
      usage: state.usage,
      trace: state.tracer.get(),
      status,
      ...(error ? { error } : {}),
    }
    state.emit({ type: "done", result, agent: this.name })
    return result
  }
}

function normalizeInput(input: Input): Message[] {
  if (typeof input === "string") return [{ role: "user", content: input }]
  if (Array.isArray(input)) return input.map(normalizeMessage)
  if (isMessage(input)) return [input]
  return [{ role: "user", content: stringify(input) }]
}

function normalizeMessage(message: Message): Message {
  if (!message.role || typeof message.content !== "string")
    throw new Error("messages must have a role and string content")
  return message
}

function isMessage(value: unknown): value is Message {
  return typeof value === "object" && value !== null && "role" in value && "content" in value
}

function normalizeCall(call: ToolCall): ToolCall {
  return { id: call.id || makeId("call"), name: call.name, input: call.input ?? {} }
}

function normalizeContext(value: Record<string, unknown> | SharedContext | undefined): SharedContext | undefined {
  if (!value) return undefined
  if ("get" in value && "set" in value && "all" in value) return value as SharedContext
  return new Context(value)
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value, Object.keys((value ?? {}) as Record<string, unknown>).sort())
  } catch {
    return String(value)
  }
}

function joinTexts(messages: readonly Message[]): string {
  return messages.map((message) => message.content).join("\n")
}

function timeoutError(message: string): Error {
  const error = new Error(message)
  error.name = "TimeoutError"
  return error
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizePlanner(value: boolean | PlannerOptions | undefined): PlannerOptions | undefined {
  if (!value) return undefined
  return value === true ? {} : value
}

function inputText(messages: readonly Message[]): string {
  return messages.map((message) => message.content).join("\n")
}

function isHandoff(value: unknown): value is { handoff: string; task?: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "handoff" in value &&
    typeof (value as { handoff?: unknown }).handoff === "string"
  )
}
