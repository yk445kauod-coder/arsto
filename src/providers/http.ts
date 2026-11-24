import type { ProviderConfig, Usage } from "../types.js"

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message)
    this.name = "HttpError"
  }
}

export interface PostJsonOptions {
  headers?: Record<string, string>
  timeoutMs?: number
  retries?: number
  signal?: AbortSignal
  fetch?: typeof fetch
}

export interface HttpResult {
  data: any
  status: number
  headers: Headers
}

/** POST JSON with per-attempt timeouts, retries and exponential backoff. */
export async function postJson(url: string, body: unknown, options: PostJsonOptions = {}): Promise<HttpResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  if (typeof fetchImpl !== "function") throw new Error("This environment does not provide fetch()")
  const retries = options.retries ?? 2
  let lastError: unknown

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (options.signal?.aborted) throw abortError()
    try {
      return await attemptPost(fetchImpl, url, body, options)
    } catch (error) {
      lastError = error
      if (options.signal?.aborted || isAbort(error)) throw abortError()
      if (!shouldRetry(error) || attempt === retries) break
      await sleep(150 * 2 ** attempt, options.signal)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function attemptPost(fetchImpl: typeof fetch, url: string, body: unknown, options: PostJsonOptions) {
  const controller = new AbortController()
  const timeout = options.timeoutMs ?? 60_000
  const timer = setTimeout(() => controller.abort(timeoutError()), timeout)
  const onAbort = () => controller.abort(abortError())
  options.signal?.addEventListener("abort", onAbort, { once: true })

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...options.headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    if (!response.ok)
      throw new HttpError(`HTTP ${response.status} from ${url}: ${text.slice(0, 500)}`, response.status, text)
    let data: any
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      throw new HttpError(`Expected JSON from ${url}, received: ${text.slice(0, 300)}`, response.status, text)
    }
    return { data, status: response.status, headers: response.headers }
  } catch (error) {
    if (controller.signal.aborted) {
      const reason = controller.signal.reason
      if (reason instanceof Error) throw reason
    }
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onAbort)
  }
}

function shouldRetry(error: unknown) {
  if (error instanceof HttpError) return error.status === 408 || error.status === 429 || (error.status ?? 0) >= 500
  return true
}

export function usageFrom(value: unknown): Partial<Usage> | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  const input = number(record.input_tokens ?? record.prompt_tokens ?? record.inputTokens)
  const output = number(record.output_tokens ?? record.completion_tokens ?? record.outputTokens)
  if (input === undefined && output === undefined) return undefined
  return {
    inputTokens: input ?? 0,
    outputTokens: output ?? 0,
    totalTokens: number(record.total_tokens ?? record.totalTokens) ?? (input ?? 0) + (output ?? 0),
  }
}

export function pickConfig(config: ProviderConfig | undefined, defaults: { temperature?: number; maxTokens?: number }) {
  const temperature = typeof config?.temperature === "number" ? config.temperature : defaults.temperature
  const maxTokens =
    typeof config?.maxTokens === "number"
      ? config.maxTokens
      : typeof config?.max_tokens === "number"
        ? (config.max_tokens as number)
        : defaults.maxTokens
  return { temperature, maxTokens }
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function abortError(): Error {
  const error = new Error("The operation was aborted")
  error.name = "AbortError"
  return error
}

function timeoutError(): Error {
  const error = new Error("The request timed out")
  error.name = "TimeoutError"
  return error
}

export function isAbort(error: unknown) {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}

export function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        reject(abortError())
      },
      { once: true },
    )
  })
}
