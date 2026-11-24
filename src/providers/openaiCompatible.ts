import { HttpError, pickConfig, postJson, usageFrom } from "./http.js"
import type { Message, Provider, ProviderRequest, ProviderResponse, ToolCall } from "../types.js"
import { makeId } from "../types.js"

export interface OpenAICompatibleOptions {
  baseURL: string
  apiKey?: string
  model: string
  headers?: Record<string, string>
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  retries?: number
  fetch?: typeof fetch
  organization?: string
}

/** Any OpenAI-style `/chat/completions` endpoint with native tool calling. */
export function openaiCompatible(options: OpenAICompatibleOptions): Provider {
  if (!options.baseURL) throw new Error("openaiCompatible() requires baseURL")
  if (!options.model) throw new Error("openaiCompatible() requires model")
  const base = options.baseURL.replace(/\/+$/, "")
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`

  return {
    name: `openai-compatible:${options.model}`,
    async generate(request: ProviderRequest): Promise<ProviderResponse> {
      const { temperature, maxTokens } = pickConfig(request.config, options)
      const headers: Record<string, string> = { ...options.headers }
      if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`
      if (options.organization) headers["openai-organization"] = options.organization

      const result = await postJson(
        url,
        {
          model: options.model,
          messages: request.messages.map(toOpenAIMessage),
          ...(request.tools.length
            ? {
                tools: request.tools.map((tool) => ({
                  type: "function",
                  function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
                })),
              }
            : {}),
          ...(temperature === undefined ? {} : { temperature }),
          ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }),
        },
        {
          headers,
          timeoutMs: options.timeoutMs,
          retries: options.retries,
          signal: request.signal,
          fetch: options.fetch,
        },
      )

      const choice = result.data?.choices?.[0]
      if (!choice)
        throw new HttpError(
          "OpenAI-compatible response had no choices",
          result.status,
          JSON.stringify(result.data).slice(0, 500),
        )
      const message = choice.message ?? {}
      const text = contentText(message.content)
      const toolCalls = normalizeToolCalls(message.tool_calls)
      return { text, ...(toolCalls.length ? { toolCalls } : {}), usage: usageFrom(result.data.usage), raw: result.data }
    },
  }
}

function toOpenAIMessage(message: Message): Record<string, unknown> {
  if (message.role === "tool")
    return {
      role: "tool",
      content: message.content,
      tool_call_id: message.toolCallId ?? message.name ?? "tool",
    }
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
  return { role: message.role, content: message.content, ...(message.name ? { name: message.name } : {}) }
}

function normalizeToolCalls(value: unknown): ToolCall[] {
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

function parseArguments(value: unknown): unknown {
  if (typeof value !== "string") return value ?? {}
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value
  if (Array.isArray(value))
    return value
      .map((part) =>
        part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : "",
      )
      .join("")
  return ""
}
