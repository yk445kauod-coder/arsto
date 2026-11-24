export type Role = "system" | "user" | "assistant" | "tool"

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export interface Message {
  role: Role
  content: string
  name?: string
  toolCallId?: string
  toolCalls?: ToolCall[]
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd?: number
}

export interface ProviderConfig {
  temperature?: number
  maxTokens?: number
  [key: string]: unknown
}

/** A JSON Schema fragment. Kept loose so callers can pass any valid schema. */
export interface JSONSchema {
  type?: string
  description?: string
  properties?: Record<string, JSONSchema>
  items?: JSONSchema
  required?: string[]
  enum?: readonly unknown[]
  [key: string]: unknown
}

export interface ToolSpec {
  name: string
  description: string
  inputSchema: JSONSchema
}

export interface ProviderRequest {
  messages: Message[]
  tools: ToolSpec[]
  config?: ProviderConfig
  signal?: AbortSignal
}

export interface ProviderResponse {
  text: string
  toolCalls?: ToolCall[]
  usage?: Partial<Usage>
  raw?: unknown
}

export interface Provider {
  readonly name: string
  generate(request: ProviderRequest): Promise<ProviderResponse>
}

export type RunStatus = "done" | "max_steps" | "timeout" | "aborted" | "error"

export interface TraceEvent {
  type: string
  time: number
  step?: number
  data?: unknown
}

export interface RunResult<T = string> {
  output: T
  steps: number
  toolCalls: number
  usage: Usage
  trace: TraceEvent[]
  status: RunStatus
  error?: string
}

export type MaybePromise<T> = T | Promise<T>

/** Conversation memory. Adapters live in `arsto/memory`. */
export interface Memory {
  get(): MaybePromise<Message[]>
  add(message: Message): MaybePromise<void>
  clear?(): MaybePromise<void>
}

export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })

export function addUsage(target: Usage, next?: Partial<Usage>): Usage {
  if (!next) return target
  const inputTokens = next.inputTokens ?? 0
  const outputTokens = next.outputTokens ?? 0
  target.inputTokens += inputTokens
  target.outputTokens += outputTokens
  target.totalTokens += next.totalTokens ?? inputTokens + outputTokens
  if (next.costUsd) target.costUsd = (target.costUsd ?? 0) + next.costUsd
  return target
}

let idCounter = 0

export function makeId(prefix = "id"): string {
  idCounter += 1
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${random}`
}
