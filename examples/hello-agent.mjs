// Run after building: node examples/hello-agent.mjs
// In your own project: import { Agent, providers } from "arsto"
import { Agent } from "../dist/index.js"
import { modelFromEnv } from "./_provider.mjs"

const agent = new Agent({
  name: "helper",
  instructions: "You are a concise, friendly assistant.",
  model: modelFromEnv(),
})

const result = await agent.run("Explain what an AI agent is in two sentences.")
console.log(result.output)
console.log(`\n[${result.status} · ${result.steps} step(s) · ${result.usage.totalTokens} tokens]`)
