import type { MaybePromise, Message } from "../types.js"

export interface Store {
  load(key: string): MaybePromise<Message[]>
  save(key: string, messages: readonly Message[]): MaybePromise<void>
  delete?(key: string): MaybePromise<void>
}

/** Optional vector-search contract. Arsto ships no embedding implementation. */
export interface VectorMemory {
  add(message: Message): Promise<void>
  search(query: string, limit?: number): Promise<Message[]>
  clear?(): Promise<void>
}
