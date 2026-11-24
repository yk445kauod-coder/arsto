// Full-screen TUI demo. Run: npx arsto tui examples/tui-demo.mjs
import { Agent, providers, tool } from "../dist/index.js"

const calculator = tool({
  name: "calculator",
  description: "Evaluate a math expression",
  input: { expression: "string" },
  run: ({ expression }) => ({ expression, result: Function(`return (${expression})`)() }),
})

export default new Agent({
  name: "demo",
  instructions: "You are a demo agent. Use the calculator when asked.",
  model: providers.mock(
    [
      { toolCalls: [{ id: "c1", name: "calculator", input: { expression: "128 * 47" } }] },
      { text: "128 × 47 = 6,016. The calculator tool confirmed it." },
    ],
    { repeatLast: true },
  ),
  tools: [calculator],
})
