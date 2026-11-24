import type { MaybePromise } from "../types.js"

export type GraphStatus = "running" | "interrupted" | "done" | "error" | "max_steps"

export interface GraphCheckpoint<S = Record<string, unknown>> {
  threadId: string
  step: number
  state: S
  next: string
  status: GraphStatus
  interrupt?: unknown
  error?: string
  updatedAt: number
}

export interface Checkpointer<S = Record<string, unknown>> {
  get(threadId: string): MaybePromise<GraphCheckpoint<S> | undefined>
  put(checkpoint: GraphCheckpoint<S>): MaybePromise<void>
  history?(threadId: string): MaybePromise<GraphCheckpoint<S>[]>
}

/** Process-local checkpointer with time-travel history. */
export function memoryCheckpointer<S = Record<string, unknown>>(): Checkpointer<S> & {
  history(threadId: string): GraphCheckpoint<S>[]
} {
  const current = new Map<string, GraphCheckpoint<S>>()
  const history = new Map<string, GraphCheckpoint<S>[]>()
  return {
    get: (threadId) => current.get(threadId),
    put: (checkpoint) => {
      const copy = structuredClone(checkpoint)
      current.set(checkpoint.threadId, copy)
      const list = history.get(checkpoint.threadId) ?? []
      list.push(copy)
      history.set(checkpoint.threadId, list)
    },
    history: (threadId) => [...(history.get(threadId) ?? [])],
  }
}

/** Durable Object / KV style checkpointer. */
export interface CheckpointStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  put<T = unknown>(key: string, value: T): Promise<void>
  list?<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>
}

export function storageCheckpointer<S = Record<string, unknown>>(storage: CheckpointStorage): Checkpointer<S> {
  return {
    async get(threadId) {
      return storage.get<GraphCheckpoint<S>>(`graph:${threadId}`)
    },
    async put(checkpoint) {
      await storage.put(`graph:${checkpoint.threadId}`, checkpoint)
      await storage.put(`graph:${checkpoint.threadId}:${checkpoint.step}`, checkpoint)
    },
    async history(threadId) {
      if (!storage.list) return []
      const values = await storage.list<GraphCheckpoint<S>>({ prefix: `graph:${threadId}:` })
      return [...values.values()].sort((a, b) => a.step - b.step)
    },
  }
}
