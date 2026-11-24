import type { Memory, Message } from "../types.js"
import type { Store } from "./types.js"

export interface StoreMemoryOptions {
  maxMessages?: number
}

/** Turns any Store into a simple memory. */
export function storeMemory(store: Store, key = "default", options: StoreMemoryOptions = {}): Memory {
  const maxMessages = options.maxMessages ?? 100
  return {
    async get() {
      const messages = await store.load(key)
      return messages.slice(-maxMessages)
    },
    async add(message) {
      const messages = await store.load(key)
      messages.push(message)
      await store.save(key, messages.slice(-maxMessages))
    },
    async clear() {
      await store.delete?.(key)
    },
  }
}

export type { Message }
