import type {
  WorkflowContext,
  WorkflowEdge,
  WorkflowNode,
  WorkflowOptions,
  WorkflowResult,
  WorkflowRunOptions,
  WorkflowStatus,
} from "./types.js"
import { makeId } from "../types.js"

export class Workflow {
  readonly name: string
  readonly description: string
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
  private readonly byId: Map<string, WorkflowNode>

  constructor(options: WorkflowOptions) {
    if (!options.nodes.length) throw new Error("Workflow requires at least one node")
    this.name = options.name ?? "workflow"
    this.description = options.description ?? ""
    this.nodes = options.nodes
    this.edges = options.edges
    this.byId = new Map(options.nodes.map((node) => [node.id, node]))
    if (this.byId.size !== options.nodes.length) throw new Error("Workflow node ids must be unique")
    for (const edge of options.edges) {
      if (!this.byId.has(edge.from)) throw new Error(`edge references missing node: ${edge.from}`)
      if (!this.byId.has(edge.to)) throw new Error(`edge references missing node: ${edge.to}`)
    }
    assertAcyclic(options.nodes, options.edges)
  }

  async run(input: string, options: WorkflowRunOptions = {}): Promise<WorkflowResult> {
    const context: WorkflowContext = {
      input,
      outputs: {},
      context: { ...(options.context ?? {}) },
      signal: options.signal,
      runId: makeId("wf"),
    }
    const memo = new Map<string, Promise<unknown>>()
    const outputs: Record<string, unknown> = {}
    let steps = 0

    const runNode = (id: string): Promise<unknown> => {
      const cached = memo.get(id)
      if (cached) return cached
      const promise = (async () => {
        if (options.signal?.aborted) throw abortError()
        const incoming = this.edges.filter((edge) => edge.to === id)
        let runInput: unknown = input
        if (incoming.length) {
          const values: { from: string; value: unknown }[] = []
          for (const edge of await Promise.all(
            incoming.map(async (edge) => ({ edge, value: await runNode(edge.from) })),
          )) {
            if (edge.value !== undefined && (edge.edge.when === undefined || edge.edge.when(edge.value, context)))
              values.push({ from: edge.edge.from, value: edge.value })
          }
          if (!values.length) return undefined
          runInput =
            values.length === 1 ? values[0]?.value : Object.fromEntries(values.map(({ from, value }) => [from, value]))
        }
        const node = this.byId.get(id)!
        steps += 1
        const value = await runWithRetries(node, runInput, context)
        outputs[id] = value
        context.outputs = outputs
        return value
      })()
      memo.set(id, promise)
      return promise
    }

    const terminal = this.nodes.filter((node) => !this.edges.some((edge) => edge.from === node.id))
    try {
      const terminalValues = await Promise.all(
        terminal.map(async (node) => ({ id: node.id, value: await runNode(node.id) })),
      )
      const activeTerminals = terminalValues.filter((item) => item.value !== undefined)
      const output =
        activeTerminals.length === 1
          ? activeTerminals[0]?.value
          : Object.fromEntries(activeTerminals.map(({ id, value }) => [id, value]))
      return { output, outputs, status: "done", steps, context: context.context }
    } catch (error) {
      const status: WorkflowStatus =
        (error as { name?: string }).name === "AbortError"
          ? "aborted"
          : (error as { name?: string }).name === "TimeoutError"
            ? "timeout"
            : "error"
      return { output: undefined, outputs, status, steps, error: errorMessage(error), context: context.context }
    }
  }
}

async function runWithRetries(node: WorkflowNode, input: unknown, context: WorkflowContext) {
  const attempts = (node.retries ?? 0) + 1
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (context.signal?.aborted) throw abortError()
    try {
      return await withTimeout(
        Promise.resolve().then(() => node.run(input, context)),
        node.timeoutMs,
        context.signal,
      )
    } catch (error) {
      lastError = error
      if (isAbort(error)) throw error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!timeoutMs && !signal) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = timeoutMs
      ? setTimeout(() => reject(timeoutError(`node timed out after ${timeoutMs}ms`)), timeoutMs)
      : undefined
    const onAbort = () => reject(abortError())
    signal?.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer)
        signal?.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        if (timer) clearTimeout(timer)
        signal?.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function isAbort(error: unknown) {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}

function abortError() {
  const error = new Error("workflow aborted")
  error.name = "AbortError"
  return error
}

function timeoutError(message: string) {
  const error = new Error(message)
  error.name = "TimeoutError"
  return error
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function assertAcyclic(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]) {
  const outgoing = new Map<string, string[]>()
  for (const node of nodes) outgoing.set(node.id, [])
  for (const edge of edges) outgoing.get(edge.from)?.push(edge.to)
  const state = new Map<string, 0 | 1 | 2>()
  const visit = (id: string) => {
    const current = state.get(id) ?? 0
    if (current === 1) throw new Error(`workflow cycle detected at ${id}`)
    if (current === 2) return
    state.set(id, 1)
    for (const next of outgoing.get(id) ?? []) visit(next)
    state.set(id, 2)
  }
  for (const node of nodes) visit(node.id)
}
