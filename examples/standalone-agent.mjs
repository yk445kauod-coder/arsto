// A tiny agent with no network: useful for checking the loop locally.
import { Agent, providers } from "../dist/index.js"

const model = providers.mock([{ text: "This reply came from a deterministic mock provider." }])
const agent = new Agent({ model })
const result = await agent.run("hello")
console.log(result.output)
