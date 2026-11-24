import type { Provider, ProviderRequest, ProviderResponse } from "../types.js"
import { HttpError, isAbort, pickConfig, postJson, usageFrom } from "./http.js"
import { finalReply, parseAgentReply, PromptProtocolError, renderPrompt, toolCallsFor } from "./prompt.js"

export interface GatewayOptions {
  endpoint?: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  retries?: number
  fetch?: typeof fetch
  /** Extra system instruction appended to the protocol prompt. */
  instructions?: string
}

/**
 * Default zero-key provider. The gateway accepts one prompt string and does not
 * expose native tool calling, so Arsto uses a strict JSON prompt protocol and
 * retries when the model breaks it.
 */
export function gateway(options: GatewayOptions = {}): Provider {
  if (!options.endpoint)
    throw new Error(
      "gateway() requires an endpoint. The Vivorax gateway is shut down; use workersAI() on Cloudflare, openaiCompatible(), or pass your own endpoint.",
    )
  const endpoint = options.endpoint
  return {
    name: "gateway",
    async generate(request: ProviderRequest): Promise<ProviderResponse> {
      const { temperature, maxTokens } = pickConfig(request.config, options)
      let prompt = renderPrompt(request)
      if (options.instructions) prompt = `${prompt}\n\n${options.instructions}`

      let lastError: unknown
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await postJson(
          endpoint,
          {
            prompt,
            config: {
              stream: false,
              ...(temperature === undefined ? {} : { temperature }),
              ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }),
            },
          },
          {
            timeoutMs: options.timeoutMs,
            retries: options.retries,
            signal: request.signal,
            fetch: options.fetch,
          },
        )
        const text = readResult(result.data)
        try {
          const reply = parseAgentReply(text)
          if (reply.action === "final")
            return { text: reply.answer ?? "", raw: result.data, usage: usageFrom(result.data.usage) }
          return { text: "", toolCalls: toolCallsFor(reply), raw: result.data, usage: usageFrom(result.data.usage) }
        } catch (error) {
          if (!(error instanceof PromptProtocolError) || attempt >= 2) {
            lastError = error
            break
          }
          prompt += `\n\nYour previous reply was:\n${text.slice(0, 2_000)}\nIt was invalid: ${error.message}\nReturn ONLY one JSON object now.`
        }
      }
      if (lastError instanceof PromptProtocolError)
        throw new Error(
          `gateway could not produce protocol JSON: ${lastError.message}\nReply: ${lastError.raw.slice(0, 500)}`,
        )
      throw lastError instanceof Error ? lastError : new Error(String(lastError))
    },
  }
}

function readResult(data: unknown): string {
  if (!data || typeof data !== "object")
    throw new HttpError("gateway returned a non-object response", undefined, String(data))
  const result = (data as Record<string, unknown>).result
  if (typeof result === "string") return result
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>
    if (typeof record.text === "string") return record.text
    if (typeof record.content === "string") return record.content
  }
  throw new HttpError("gateway response did not contain a string result", undefined, JSON.stringify(data).slice(0, 500))
}

export { finalReply, isAbort }
