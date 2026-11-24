import type { Provider, ProviderRequest, ProviderResponse, ToolCall } from "../types.js"
import { makeId } from "../types.js"
import { usageFrom } from "./http.js"
import { parseAgentReply } from "./prompt.js"

export interface WorkersAIBinding {
  run(model: string, input: unknown): Promise<unknown>
}

export interface WorkersAIOptions {
  binding: WorkersAIBinding
  model?: string
  temperature?: number
  maxTokens?: number
}

export const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"

/**
 * Cloudflare Workers AI provider. No API key, no egress: the model runs on
 * Cloudflare's edge through the `AI` binding.
 */
export function workersAI(options: WorkersAIOptions): Provider {
  if (!options.binding?.run) throw new Error("workersAI() requires an AI binding")
  const model = options.model ?? DEFAULT_WORKERS_AI_MODEL
  return {
    name: `workers-ai:${model}`,
    async generate(request: ProviderRequest): Promise<ProviderResponse> {
      const body: Record<string, unknown> = {
        messages: request.messages.map(toMessage),
        ...(request.tools.length
          ? {
              tools: request.tools.map((tool) => ({
                type: "function",
                function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
              })),
            }
          : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      }
      const raw = await options.binding.run(model, body)
      const record = (raw ?? {}) as Record<string, unknown>
      const text = textFrom(record)
      const toolCalls = toolCallsFrom(record)
      if (!toolCalls.length && request.tools.length && text.trim().startsWith("{")) {
        try {
          const reply = parseAgentReply(text)
          if (reply.action === "tool" && reply.tool)
            return {
              text: "",
              toolCalls: [{ id: makeId("call"), name: reply.tool, input: reply.input ?? {} }],
              usage: usageFrom(record.usage),
              raw,
            }
        } catch {
          // Not protocol JSON; treat it as the final answer.
        }
      }
      return { text, ...(toolCalls.length ? { toolCalls } : {}), usage: usageFrom(record.usage), raw }
    },
  }
}

function toMessage(message: ProviderRequest["messages"][number]) {
  if (message.role === "tool")
    return { role: "tool", content: message.content, tool_call_id: message.toolCallId ?? message.name ?? "tool" }
  if (message.role === "assistant" && message.toolCalls?.length)
    return {
      role: "assistant",
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
      })),
    }
  return { role: message.role, content: message.content }
}

function textFrom(record: Record<string, unknown>): string {
  if (typeof record.response === "string") return record.response
  const choices = record.choices
  if (Array.isArray(choices)) {
    const first = choices[0] as { message?: { content?: unknown } } | undefined
    if (typeof first?.message?.content === "string") return first.message.content
  }
  return ""
}

function toolCallsFrom(record: Record<string, unknown>): ToolCall[] {
  const choices = record.choices
  const value =
    (Array.isArray(choices) && (choices[0] as { message?: { tool_calls?: unknown } })?.message?.tool_calls) ||
    record.tool_calls
  if (!Array.isArray(value)) return []
  return value
    .filter((call): call is Record<string, unknown> => Boolean(call) && typeof call === "object")
    .map((call) => {
      const fn = (call.function ?? {}) as Record<string, unknown>
      return {
        id: typeof call.id === "string" ? call.id : makeId("call"),
        name: typeof fn.name === "string" ? fn.name : "unknown",
        input: parseArguments(fn.arguments),
      }
    })
}

function parseArguments(value: unknown) {
  if (typeof value !== "string") return value ?? {}
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}
