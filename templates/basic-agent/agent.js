/* global process */
import { Agent, providers } from "arsto"

export const agent = new Agent({
  name: "helper",
  instructions: "You are a concise, useful assistant.",
  model: providers.openaiCompatible({
    baseURL: process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: process.env.ARSTO_API_KEY ?? "local",
    model: process.env.ARSTO_MODEL ?? "llama3.1",
  }),
})
