// Run after building: node examples/tools-agent.mjs
import { Agent, tool } from "../dist/index.js"
import { modelFromEnv } from "./_provider.mjs"
import { calculator, datetime } from "../dist/tools/index.js"

const getWeather = tool({
  name: "get_weather",
  description: "Get the simulated weather for a city",
  input: { city: "string" },
  run: async ({ city }) => ({ city, tempC: 29, sky: "clear" }),
})

const agent = new Agent({
  name: "assistant",
  instructions: "Use tools when they help. Explain the result briefly.",
  model: modelFromEnv(),
  tools: [getWeather, calculator(), datetime()],
})

const result = await agent.run("What is the weather in Alexandria, and what is 23 * 19?")
console.log(result.output)
