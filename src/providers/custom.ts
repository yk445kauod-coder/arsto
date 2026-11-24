import type { MaybePromise, Provider, ProviderRequest, ProviderResponse } from "../types.js"

export type CustomProviderFn = (request: ProviderRequest) => MaybePromise<ProviderResponse | string>

/** Wrap any async function as a provider. */
export function custom(fn: CustomProviderFn): Provider {
  if (typeof fn !== "function") throw new Error("custom() requires a function")
  return {
    name: "custom",
    async generate(request) {
      const result = await fn(request)
      return typeof result === "string" ? { text: result } : result
    },
  }
}
