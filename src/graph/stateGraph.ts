import type { MaybePromise } from "../types.js"
import { makeId } from "../types.js"
import { memoryCheckpointer, type Checkpointer, type GraphCheckpoint, type GraphStatus } from "./checkpoint.js"

export const END = "__end__"

export interface GraphContext {
  step: number
  threadId: string
  signal?: AbortSignal
  resume?: unknown
}

export type GraphNode<S extends Record<string, any>> = (
  state: S,
  context: GraphContext,
) => MaybePromise<Partial<S> | S | void>

export type GraphRouter<S extends Record<string, any>> = (state: S, context: GraphContext) => string

export class GraphInterrupt extends Error {
  constructor(readonly payload: unknown) {
    super("graph interrupted for human input")
    this.name = "GraphInterrupt"
  }
}

/** Pause a graph node and surface a payload to the caller. Resume with `graph.resume`. */
export function interrupt(payload: unknown): never {
  throw new GraphInterrupt(payload)
}

export interface StateGraphOptions<S extends Record<string, any>> {
  state?: S
  reducers?: { [K in keyof S]?: (current: S[K], update: S[K]) => S[K] }
}

export interface CompileOptions<S extends Record<string, any>> {
  checkpointer?: Checkpointer<S>
  maxSteps?: number
}

export interface GraphRunOptions {
  threadId?: string
  signal?: AbortSignal
}

export interface GraphResult<S> {
  state: S
  status: GraphStatus
  step: number
  threadId: string
  next?: string
  interrupt?: unknown
  error?: string
  checkpoint?: GraphCheckpoint<S>
}

export class StateGraph<S extends Record<string, any> = Record<string, any>> {
  private readonly nodes = new Map<string, GraphNode<S>>()
  private readonly edges = new Map<string, string>()
  private readonly conditional = new Map<string, GraphRouter<S>>()
  private entry?: string
  private readonly reducers: NonNullable<StateGraphOptions<S>["reducers"]>

  constructor(options: StateGraphOptions<S> = {}) {
    this.reducers = options.reducers ?? {}
  }

  addNode(name: string, node: GraphNode<S>): this {
    if (!name || name === END) throw new Error(`invalid node name: ${name}`)
    if (this.nodes.has(name)) throw new Error(`duplicate node: ${name}`)
    this.nodes.set(name, node)
    return this
  }

  addEdge(from: string, to: string): this {
    this.edges.set(from, to)
    return this
  }

  addConditionalEdge(from: string, router: GraphRouter<S>): this {
    this.conditional.set(from, router)
    return this
  }

  setEntryPoint(name: string): this {
    this.entry = name
    return this
  }

  compile(options: CompileOptions<S> = {}): CompiledStateGraph<S> {
    const entry = this.entry ?? this.nodes.keys().next().value
    if (!entry) throw new Error("StateGraph has no nodes")
    if (!this.nodes.has(entry)) throw new Error(`entry node does not exist: ${entry}`)
    for (const node of this.nodes.keys()) {
      const target = this.edges.get(node)
      if (target && target !== END && !this.nodes.has(target)) throw new Error(`edge points to missing node: ${target}`)
    }
    return new CompiledStateGraph(
      this.nodes,
      this.edges,
      this.conditional,
      entry,
      this.reducers,
      options.checkpointer ?? memoryCheckpointer<S>(),
      options.maxSteps ?? 25,
    )
  }
}

export class CompiledStateGraph<S extends Record<string, any>> {
  constructor(
    private readonly nodes: Map<string, GraphNode<S>>,
    private readonly edges: Map<string, string>,
    private readonly conditional: Map<string, GraphRouter<S>>,
    private readonly entry: string,
    private readonly reducers: NonNullable<StateGraphOptions<S>["reducers"]>,
    private readonly checkpointer: Checkpointer<S>,
    private readonly maxSteps: number,
  ) {}

  async invoke(input: Partial<S>, options: GraphRunOptions = {}): Promise<GraphResult<S>> {
    const threadId = options.threadId ?? makeId("thread")
    const existing = await this.checkpointer.get(threadId)
    const state = { ...((existing?.state ?? {}) as S), ...input }
    const next = existing?.next && existing.next !== END ? existing.next : this.entry
    return this.execute(state, next, threadId, options.signal)
  }

  async resume(
    threadId: string,
    value?: Partial<S>,
    options: Omit<GraphRunOptions, "threadId"> = {},
  ): Promise<GraphResult<S>> {
    const checkpoint = await this.checkpointer.get(threadId)
    if (!checkpoint) throw new Error(`no checkpoint for thread: ${threadId}`)
    const state = { ...checkpoint.state, ...(value ?? {}) } as S
    if (checkpoint.status !== "interrupted" && checkpoint.status !== "running" && checkpoint.status !== "max_steps")
      throw new Error(`thread ${threadId} is not resumable (status: ${checkpoint.status})`)
    return this.execute(state, checkpoint.next, threadId, options.signal, value)
  }

  async getState(threadId: string): Promise<GraphCheckpoint<S> | undefined> {
    return this.checkpointer.get(threadId)
  }

  async history(threadId: string): Promise<GraphCheckpoint<S>[]> {
    return (await this.checkpointer.history?.(threadId)) ?? []
  }

  private async execute(
    initial: S,
    start: string,
    threadId: string,
    signal?: AbortSignal,
    resume?: Partial<S>,
  ): Promise<GraphResult<S>> {
    let state = { ...initial }
    let next = start
    let step = 0
    let resumeValue: unknown = resume

    for (;;) {
      if (signal?.aborted) return this.finish(state, "error", step, threadId, "", "graph aborted")
      if (step >= this.maxSteps)
        return this.finish(state, "max_steps", step, threadId, next, "maximum graph steps reached")
      const node = this.nodes.get(next)
      if (!node) return this.finish(state, "error", step, threadId, next, `missing node: ${next}`)
      step += 1
      try {
        const update = await node(state, { step, threadId, signal, resume: resumeValue })
        resumeValue = undefined
        if (update) state = this.merge(state, update as Partial<S>)
      } catch (error) {
        if (error instanceof GraphInterrupt) {
          const checkpoint = this.checkpoint(state, step, threadId, next, "interrupted", error.payload)
          await this.checkpointer.put(checkpoint)
          return { state, status: "interrupted", step, threadId, next, interrupt: error.payload, checkpoint }
        }
        return this.finish(state, "error", step, threadId, next, error instanceof Error ? error.message : String(error))
      }

      const router = this.conditional.get(next)
      const target = router ? router(state, { step, threadId, signal }) : this.edges.get(next)
      if (!target || target === END) {
        const checkpoint = this.checkpoint(state, step, threadId, END, "done")
        await this.checkpointer.put(checkpoint)
        return { state, status: "done", step, threadId, checkpoint }
      }
      next = target
      await this.checkpointer.put(this.checkpoint(state, step, threadId, next, "running"))
    }
  }

  private merge(state: S, update: Partial<S>): S {
    const next = { ...state } as S
    for (const [key, value] of Object.entries(update)) {
      const reducer = this.reducers[key as keyof S] as
        ((current: S[keyof S], update: S[keyof S]) => S[keyof S]) | undefined
      next[key as keyof S] = reducer ? reducer(next[key as keyof S], value as S[keyof S]) : (value as S[keyof S])
    }
    return next
  }

  private checkpoint(
    state: S,
    step: number,
    threadId: string,
    next: string,
    status: GraphStatus,
    interrupt?: unknown,
    error?: string,
  ): GraphCheckpoint<S> {
    return { threadId, step, state: structuredClone(state), next, status, interrupt, error, updatedAt: Date.now() }
  }

  private async finish(
    state: S,
    status: GraphStatus,
    step: number,
    threadId: string,
    next: string,
    error: string,
  ): Promise<GraphResult<S>> {
    const checkpoint = this.checkpoint(state, step, threadId, next, status, undefined, error)
    await this.checkpointer.put(checkpoint)
    return { state, status, step, threadId, next, error, checkpoint }
  }
}
