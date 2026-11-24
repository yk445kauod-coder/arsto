// Run after building: node examples/memory-chat.mjs
import { createInterface } from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"
import { Agent, memory } from "../dist/index.js"
import { modelFromEnv } from "./_provider.mjs"

const agent = new Agent({
  name: "chat",
  instructions: "You are a helpful conversational assistant. Remember earlier turns.",
  model: modelFromEnv(),
  memory: memory.shortTerm({ maxTokens: 4000, maxMessages: 40 }),
})

const readline = createInterface({ input, output })
console.log("Memory chat. Type exit to quit.")
for (;;) {
  const line = await readline.question("you> ")
  if (line.trim() === "exit") break
  const result = await agent.run(line)
  console.log(`\n${result.output}\n`)
}
readline.close()
