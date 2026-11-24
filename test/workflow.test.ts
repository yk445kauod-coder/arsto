import { describe, expect, it } from "vitest"
import { Workflow, agentNode, condition, merge, node, transform } from "../src/workflow/index.js"
import { Agent } from "../src/agent.js"
import { mock } from "../src/providers/index.js"

describe("Workflow", () => {
  it("runs a sequential pipeline", async () => {
    const workflow = new Workflow({
      nodes: [
        transform("start", (input) => Number(input)),
        transform("double", (n) => Number(n) * 2),
        transform("increment", (n) => Number(n) + 1),
      ],
      edges: [
        { from: "start", to: "double" },
        { from: "double", to: "increment" },
      ],
    })
    const result = await workflow.run("5")
    expect(result.status).toBe("done")
    expect(result.output).toBe(11)
    expect(result.steps).toBe(3)
  })

  it("routes through conditional edges", async () => {
    const workflow = new Workflow({
      nodes: [
        transform("value", () => 10),
        condition("check", (value) => Number(value) > 5),
        transform("big", () => "big"),
        transform("small", () => "small"),
      ],
      edges: [
        { from: "value", to: "check" },
        { from: "check", to: "big", when: (value: any) => value.result === true },
        { from: "check", to: "small", when: (value: any) => value.result === false },
      ],
    })
    const result = await workflow.run("go")
    expect(result.output).toBe("big")
  })

  it("fans out and merges branches", async () => {
    const workflow = new Workflow({
      nodes: [
        transform("start", () => "x"),
        transform("a", (input) => `a:${input}`),
        transform("b", (input) => `b:${input}`),
        merge("both", (values) => Object.values(values).join("+")),
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "start", to: "b" },
        { from: "a", to: "both" },
        { from: "b", to: "both" },
      ],
    })
    const result = await workflow.run("go")
    expect(result.output).toBe("a:x+b:x")
  })

  it("retries failed nodes", async () => {
    let attempts = 0
    const workflow = new Workflow({
      nodes: [
        node(
          "flaky",
          () => {
            attempts += 1
            if (attempts < 3) throw new Error("not yet")
            return "ok"
          },
          { retries: 2 },
        ),
      ],
      edges: [],
    })
    const result = await workflow.run("go")
    expect(result.status).toBe("done")
    expect(result.output).toBe("ok")
    expect(attempts).toBe(3)
  })

  it("reports node timeouts", async () => {
    const workflow = new Workflow({
      nodes: [
        node("slow", async () => new Promise((resolve) => setTimeout(() => resolve("late"), 50)), { timeoutMs: 10 }),
      ],
      edges: [],
    })
    const result = await workflow.run("go")
    expect(result.status).toBe("timeout")
  })

  it("rejects cycles", () => {
    expect(
      () =>
        new Workflow({
          nodes: [transform("a", () => 1), transform("b", () => 2)],
          edges: [
            { from: "a", to: "b" },
            { from: "b", to: "a" },
          ],
        }),
    ).toThrow(/cycle/)
  })

  it("runs an agent node with shared context", async () => {
    const agent = new Agent({ name: "worker", model: mock([{ text: "agent-output" }]) })
    const workflow = new Workflow({
      nodes: [agentNode("ask", agent, { prompt: (input) => String(input) })],
      edges: [],
    })
    const result = await workflow.run("hello", { context: { tenant: "acme" } })
    expect(result.output).toBe("agent-output")
  })
})
