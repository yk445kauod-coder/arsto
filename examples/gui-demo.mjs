// Deterministic agent for the GUI demo: one tool call, then a final answer.
import { Agent, providers, tool } from "../dist/index.js"
import { Workflow, transform } from "../dist/workflow/index.js"

const calculator = tool({
  name: "calculator",
  description: "Evaluate a mathematical expression",
  input: { expression: "string" },
  run: ({ expression }) => ({ expression, result: Function(`return (${expression})`)() }),
})

export const agents = {
  helper: new Agent({
    name: "helper",
    instructions: "You are a concise demo agent. Use tools when asked.",
    model: providers.mock(
      [
        { toolCalls: [{ id: "c1", name: "calculator", input: { expression: "128 * 47" } }] },
        { text: "128 × 47 = 6,016. I used the calculator tool and verified the step." },
      ],
      { repeatLast: true },
    ),
    tools: [calculator],
  }),
}

export const workflows = {
  double: new Workflow({
    name: "double",
    nodes: [transform("double", (input) => Number(input) * 2)],
    edges: [],
  }),
}
