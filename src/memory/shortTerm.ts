import type { Message } from "../types.js"
import { estimateTokens } from "../guards.js"
import type { Memory } from "../types.js"
import type { Store } from "./types.js"

export interface ShortTermOptions {
  maxTokens?: number
  maxMessages?: number
  initial?: readonly Message[]
  store?: Store
  key?: string
  /** Keep system messages even when older turns are trimmed. Default: true. */
  preserveSystem?: boolean
}

export interface ShortTermMemory extends Memory {
  readonly messages: Message[]
  trim(): void
  clear(): Promise<void>
}

/** A sliding window with token-estimate trimming. */
export function shortTerm(options: ShortTermOptions = {}): ShortTermMemory {
  const maxTokens = options.maxTokens ?? 2_000
  const maxMessages = options.maxMessages ?? 40
  const preserveSystem = options.preserveSystem ?? true
  const messages: Message[] = [...(options.initial ?? [])]
  let loaded = false

  const ensure = async () => {
    if (loaded || !options.store) return
    loaded = true
    messages.unshift(...(await options.store.load(options.key ?? "default")))
    trim()
  }

  const trim = () => {
    const system: Message[] = []
    const rest: Message[] = []
    for (const message of messages) {
      if (preserveSystem && message.role === "system") system.push(message)
      else rest.push(message)
    }
    while (rest.length > maxMessages) rest.shift()
    while (
      rest.length > 1 &&
      estimateTokens([...system, ...rest].map((message) => message.content).join("\n")) > maxTokens
    )
      rest.shift()
    messages.splice(0, messages.length, ...system, ...rest)
  }

  const persist = async () => {
    if (options.store) await options.store.save(options.key ?? "default", messages)
  }

  return {
    messages,
    async get() {
      await ensure()
      trim()
      return [...messages]
    },
    async add(message) {
      await ensure()
      messages.push(message)
      trim()
      await persist()
    },
    async clear() {
      messages.length = 0
      if (options.store?.delete) await options.store.delete(options.key ?? "default")
    },
    trim,
  }
}
