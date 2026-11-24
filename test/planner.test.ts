import { describe, expect, it } from "vitest"
import { Agent, parsePlan, tool } from "../src/index.js"
import { mock } from "../src/providers/index.js"

const echo = tool({
  name: "echo",
  description: "Echo",
  input: { value: "string" },
  run: ({ value }) => value,
})

describe("planner mode", () => {
  it("drafts a plan before the loop and injects it into the prompt", async () => {
    const provider = mock([
      { text: '{"steps":["inspect the input","call echo","answer"]}' },
      { toolCalls: [{ id: "c1", name: "echo", input: { value: "x" } }] },
      { text: "finished" },
    ])
    const agent = new Agent({ model: provider, tools: [echo], planner: true })
    const result = await agent.run("do the task")

    expect(result.status).toBe("done")
    expect(result.output).toBe("finished")
    expect(provider.calls[0]?.messages[0]?.content).toContain("planner")
    expect(provider.calls[1]?.messages.some((message) => message.content.includes("Plan:"))).toBe(true)
    expect(provider.calls[1]?.messages.some((message) => message.content.includes("inspect the input"))).toBe(true)
  })

  it("replans after a tool failure and continues", async () => {
    const broken = tool({
      name: "broken",
      description: "Fails",
      input: {},
      run: () => {
        throw new Error("offline")
      },
    })
    const provider = mock([
      { text: '{"steps":["try the broken tool"]}' },
      { toolCalls: [{ id: "c1", name: "broken", input: {} }] },
      { text: '{"steps":["skip the broken tool","answer directly"]}' },
      { text: "recovered" },
    ])
    const agent = new Agent({ model: provider, tools: [broken], planner: true })
    const result = await agent.run("do it")

    expect(result.status).toBe("done")
    expect(result.output).toBe("recovered")
    expect(provider.calls).toHaveLength(4)
    expect(provider.calls[3]?.messages.some((message) => message.content.includes("skip the broken tool"))).toBe(true)
  })

  it("parses string and object steps", () => {
    expect(parsePlan('{"steps":["a","b"]}')).toEqual({ steps: ["a", "b"], raw: { steps: ["a", "b"] } })
    expect(parsePlan('{"steps":[{"title":"a"},"b"]}')?.steps).toEqual(["a", "b"])
    expect(parsePlan("not json")).toBeUndefined()
  })
})
