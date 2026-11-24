import type { Message, Provider } from "../types.js"
import { estimateTokens } from "../guards.js"
import type { Memory } from "../types.js"

export interface SummaryOptions {
  model: Provider
  /** Token estimate at which old turns are summarized. Default: 2000. */
  maxTokens?: number
  /** Number of recent messages to keep verbatim. Default: 6. */
  keepRecent?: number
  initial?: readonly Message[]
  instructions?: string
}

export interface SummaryMemory extends Memory {
  readonly messages: Message[]
  clear(): Promise<void>
}

/**
 * Keeps recent turns verbatim and replaces older ones with a model-written
 * summary. Summarization is awaited in `add`, so the next read is coherent.
 */
export function summary(options: SummaryOptions): SummaryMemory {
  const maxTokens = options.maxTokens ?? 2_000
  const keepRecent = Math.max(2, options.keepRecent ?? 6)
  const messages: Message[] = [...(options.initial ?? [])]

  const totalTokens = () => estimateTokens(messages.map((message) => message.content).join("\n"))

  const summarize = async () => {
    if (totalTokens() <= maxTokens || messages.length <= keepRecent) return
    const recent = messages.slice(-keepRecent)
    const old = messages.slice(0, -keepRecent)
    if (!old.length) return
    const transcript = old.map((message) => `${message.role.toUpperCase()}: ${message.content}`).join("\n")
    const response = await options.model.generate({
      messages: [
        {
          role: "system",
          content:
            options.instructions ??
            "Summarize the conversation so far in compact bullet points. Preserve facts, decisions, names, and open questions. Reply with the summary only.",
        },
        { role: "user", content: transcript },
      ],
      tools: [],
      config: { temperature: 0.2, maxTokens: 500 },
    })
    const summary = response.text.trim()
    messages.splice(
      0,
      messages.length,
      { role: "system", content: `Summary of earlier conversation:\n${summary}` },
      ...recent,
    )
  }

  return {
    messages,
    async get() {
      await summarize()
      return [...messages]
    },
    async add(message) {
      messages.push(message)
      await summarize()
    },
    async clear() {
      messages.length = 0
    },
  }
}
