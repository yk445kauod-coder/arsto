import { Agent, Context } from "./agent.js"
import { tool, type ToolDefinition } from "./tool.js"
import type { Provider, RunResult, RunStatus } from "./types.js"

export type TeamMode = "sequential" | "parallel" | "supervisor"

export interface HandoffOptions {
  name?: string
  description?: string
}

export interface HandoffTool extends ToolDefinition {
  readonly handoffTarget?: string
}

/** A tool that transfers control to another agent. */
export function handoff(target: Agent, options: HandoffOptions = {}): HandoffTool {
  const name = options.name ?? `handoff_to_${slug(target.name)}`
  const base = tool({
    name,
    description:
      options.description ??
      `Transfer control to the "${target.name}" agent. Use this when another agent is better suited for the task.`,
    input: { task: "string" },
    metadata: { handoffAgent: target, handoff: true },
    run: async ({ task }: { task: string }) => ({ handoff: target.name, task }),
  })
  return { ...base, handoffTarget: target.name }
}

export interface TeamOptions {
  name?: string
  agents: readonly Agent[]
  mode?: TeamMode
  context?: Record<string, unknown>
}

export interface TeamRunOptions {
  signal?: AbortSignal
  maxSteps?: number
  context?: Record<string, unknown>
}

export interface TeamResult {
  output: string
  status: RunStatus
  mode: TeamMode
  runs: RunResult[]
  context: Record<string, unknown>
}

/**
 * Multi-agent orchestration:
 * - sequential: a pipeline where each agent receives the previous output.
 * - parallel: fan out the same input and merge the answers.
 * - supervisor: the first agent gets delegation tools for the workers and aggregates.
 */
export class Team {
  readonly name: string
  readonly agents: readonly Agent[]
  readonly mode: TeamMode
  private readonly context: Record<string, unknown>

  constructor(options: TeamOptions) {
    if (!options.agents.length) throw new Error("Team requires at least one agent")
    this.name = options.name ?? "team"
    this.agents = options.agents
    this.mode = options.mode ?? "sequential"
    this.context = { ...(options.context ?? {}) }
  }

  async run(input: string, options: TeamRunOptions = {}): Promise<TeamResult> {
    const context = new Context({ ...this.context, ...(options.context ?? {}) })
    if (this.mode === "parallel") return this.parallel(input, context, options)
    if (this.mode === "supervisor") return this.supervisor(input, context, options)
    return this.sequential(input, context, options)
  }

  private async sequential(input: string, context: Context, options: TeamRunOptions): Promise<TeamResult> {
    const runs: RunResult[] = []
    let current = input
    for (const agent of this.agents) {
      const result = await agent.run(current, {
        context,
        signal: options.signal,
        ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
      })
      runs.push(result)
      if (result.status !== "done")
        return { output: result.output, status: result.status, mode: "sequential", runs, context: context.all() }
      current = result.output
    }
    return { output: current, status: "done", mode: "sequential", runs, context: context.all() }
  }

  private async parallel(input: string, context: Context, options: TeamRunOptions): Promise<TeamResult> {
    const runs = await Promise.all(
      this.agents.map((agent) =>
        agent.run(input, {
          context,
          signal: options.signal,
          ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
        }),
      ),
    )
    const failed = runs.find((result) => result.status !== "done")
    const output = runs
      .map((result, index) => `## ${this.agents[index]?.name ?? `agent ${index + 1}`}\n${result.output}`)
      .join("\n\n")
    return { output, status: failed?.status ?? "done", mode: "parallel", runs, context: context.all() }
  }

  private async supervisor(input: string, context: Context, options: TeamRunOptions): Promise<TeamResult> {
    const [lead, ...workers] = this.agents
    if (!lead) throw new Error("Team requires a lead agent")
    if (!workers.length) {
      const result = await lead.run(input, { context, signal: options.signal })
      return {
        output: result.output,
        status: result.status,
        mode: "supervisor",
        runs: [result],
        context: context.all(),
      }
    }

    const workerRuns: RunResult[] = []
    const tools: ToolDefinition[] = workers.map((worker) => delegateTool(worker, context, workerRuns, options))
    const supervisor = new Agent({
      name: `${lead.name}_supervisor`,
      instructions: [
        lead.instructions,
        "You are the supervisor. Delegate independent parts of the task to your worker tools, then combine their results into one final answer.",
      ]
        .filter(Boolean)
        .join("\n\n"),
      model: lead.model,
      memory: lead.memory,
      tools: [...lead.tools, ...tools],
      context,
      ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
    })
    const result = await supervisor.run(input, { context, signal: options.signal })
    return {
      output: result.output,
      status: result.status,
      mode: "supervisor",
      runs: [result, ...workerRuns],
      context: context.all(),
    }
  }
}

function delegateTool(worker: Agent, context: Context, runs: RunResult[], options: TeamRunOptions): ToolDefinition {
  return tool({
    name: `delegate_to_${slug(worker.name)}`,
    description: `Delegate a self-contained task to the "${worker.name}" agent and return its result.`,
    input: { task: "string" },
    run: async ({ task }: { task: string }) => {
      const result = await worker.run(task, {
        context,
        signal: options.signal,
        ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
      })
      runs.push(result)
      return {
        output: { status: result.status, output: result.output },
        observation: `[${worker.name}] ${result.output}`,
      }
    },
  })
}

function slug(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "agent"
  )
}

export interface DelegateOptions {
  context?: Record<string, unknown>
}

/** Wraps one agent call as a tool for custom supervisors. */
export function delegate(worker: Agent, options: DelegateOptions = {}): ToolDefinition {
  return tool({
    name: `delegate_to_${slug(worker.name)}`,
    description: `Delegate a task to the "${worker.name}" agent.`,
    input: { task: "string" },
    run: async ({ task }: { task: string }) => {
      const result = await worker.run(task, { context: options.context })
      return {
        output: { status: result.status, output: result.output },
        observation: `[${worker.name}] ${result.output}`,
      }
    },
  })
}

export type { Provider }
