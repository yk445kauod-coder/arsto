import type { Provider, ProviderRequest, ProviderResponse } from "../types.js"

export interface MockStep extends Omit<ProviderResponse, "text"> {
  text?: string
  /** When set, the mock rejects with this error instead of responding. */
  error?: Error | string
  /** Delay in milliseconds before responding. */
  delay?: number
}

export type MockHandler = (request: ProviderRequest, index: number) => MockStep | Promise<MockStep>

export interface MockProvider extends Provider {
  readonly calls: ProviderRequest[]
}

/**
 * Deterministic provider for tests and examples. Responses are consumed in
 * order. When the script is exhausted the provider fails loudly unless
 * `repeatLast` is enabled, so an unexpected extra model turn cannot pass
 * silently.
 */
export function mock(script: readonly MockStep[] | MockHandler, options: { repeatLast?: boolean } = {}): MockProvider {
  const steps = typeof script === "function" ? undefined : [...script]
  const calls: ProviderRequest[] = []
  let index = 0

  return {
    name: "mock",
    calls,
    async generate(request) {
      calls.push(request)
      const current = index++
      const step =
        steps === undefined
          ? await (script as MockHandler)(request, current)
          : (steps[current] ?? (options.repeatLast ? steps.at(-1) : undefined))

      if (!step) throw new Error(`mock provider exhausted after ${steps?.length ?? current} response(s)`)

      if (step.delay) await sleep(step.delay, request.signal)
      if (step.error) throw typeof step.error === "string" ? new Error(step.error) : step.error

      return {
        text: step.text ?? "",
        toolCalls: step.toolCalls,
        usage: step.usage,
        raw: step.raw,
      }
    },
  }
}

function sleep(ms: number, signal?: AbortSignal) {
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

function abortError() {
  const error = new Error("The operation was aborted")
  error.name = "AbortError"
  return error
}
