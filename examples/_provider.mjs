// Choose a provider from env, with a local Ollama fallback.
// ARSTO_GATEWAY_URL points at any prompt-protocol gateway.
// OPENAI_API_KEY enables any OpenAI-compatible endpoint.
import { providers } from "../dist/index.js"

export function modelFromEnv() {
  if (process.env.ARSTO_GATEWAY_URL) return providers.gateway({ endpoint: process.env.ARSTO_GATEWAY_URL })
  if (process.env.OPENAI_API_KEY)
    return providers.openaiCompatible({
      baseURL: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    })
  return providers.openaiCompatible({
    baseURL: process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: process.env.ARSTO_API_KEY ?? "ollama",
    model: process.env.ARSTO_MODEL ?? "llama3.1",
  })
}
