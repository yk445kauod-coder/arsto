import { describe, expect, it, vi } from "vitest"
import { Agent, printTrace, tool } from "../src/index.js"
import { mock } from "../src/providers/index.js"

const echo = tool({
  name: "echo",
  description: "Echo a value",
  input: { value: "any" },
  run: ({ value }) => ({ value }),
})

describe("Agent run loop", () => {
  it("executes a tool, feeds the observation back, and returns the final answer", async () => {
    const add = tool({
      name: "add",
      description: "Add two numbers",
      input: { a: "number", b: "number" },
      run: ({ a, b }) => a + b,
    })
    const provider = mock([
      { toolCalls: [{ id: "call_1", name: "add", input: { a: 2, b: 3 } }], usage: { inputTokens: 6, outputTokens: 0 } },
      { text: "The answer is 5.", usage: { inputTokens: 10, outputTokens: 4 } },
    ])
    const agent = new Agent({ name: "math", instructions: "Use tools.", model: provider, tools: [add] })

    const result = await agent.run("What is 2 + 3?")

    expect(result.status).toBe("done")
    expect(result.output).toBe("The answer is 5.")
    expect(result.steps).toBe(2)
    expect(result.toolCalls).toBe(1)
    expect(result.usage).toMatchObject({ inputTokens: 16, outputTokens: 4, totalTokens: 20 })
    const secondCall = provider.calls[1]
    expect(secondCall?.messages.find((message) => message.role === "tool")?.content).toBe("5")
  })

  it("returns tool errors to the model and lets it recover", async () => {
    const broken = tool({
      name: "broken",
      description: "Fails",
      input: { value: "string" },
      run: () => {
        throw new Error("database offline")
      },
    })
    const provider = mock([
      { toolCalls: [{ id: "c1", name: "broken", input: { value: "x" } }] },
      { text: "I could not run the tool." },
    ])
    const agent = new Agent({ model: provider, tools: [broken] })
    const result = await agent.run("try it")

    expect(result.status).toBe("done")
    expect(result.output).toBe("I could not run the tool.")
    expect(provider.calls[1]?.messages.find((message) => message.role === "tool")?.content).toContain(
      "database offline",
    )
  })

  it("stops at maxSteps", async () => {
    const provider = mock((_request, index) => ({
      toolCalls: [{ id: `c${index}`, name: "echo", input: { value: index } }],
    }))
    const agent = new Agent({ model: provider, tools: [echo], maxSteps: 2 })
    const result = await agent.run("loop")

    expect(result.status).toBe("max_steps")
    expect(result.steps).toBe(2)
    expect(provider.calls).toHaveLength(2)
    expect(result.error).toMatch(/maximum steps/)
  })

  it("times out a slow model call", async () => {
    const provider = mock([{ text: "late", delay: 50 }])
    const agent = new Agent({ model: provider, timeoutMs: 10 })
    const result = await agent.run("hello")

    expect(result.status).toBe("timeout")
    expect(result.error).toMatch(/timed out|timeout/)
  })

  it("honours an abort signal", async () => {
    const provider = mock([{ text: "late", delay: 80 }])
    const agent = new Agent({ model: provider })
    const controller = new AbortController()
    const promise = agent.run("hello", { signal: controller.signal })
    setTimeout(() => controller.abort(), 10)
    const result = await promise

    expect(result.status).toBe("aborted")
  })

  it("asks for approval and skips denied tools", async () => {
    const dangerous = tool({ name: "danger", description: "Danger", input: {}, run: () => "boom" })
    const provider = mock([{ toolCalls: [{ id: "c1", name: "danger", input: {} }] }, { text: "Denied, so I stopped." }])
    const agent = new Agent({ model: provider, tools: [dangerous], requireApproval: () => false })
    const result = await agent.run("go")

    expect(result.status).toBe("done")
    expect(provider.calls[1]?.messages.find((message) => message.role === "tool")?.content).toMatch(/denied/)
  })

  it("stops when maxToolCalls is reached", async () => {
    const provider = mock([
      {
        toolCalls: [
          { id: "c1", name: "echo", input: { value: 1 } },
          { id: "c2", name: "echo", input: { value: 2 } },
        ],
      },
    ])
    const agent = new Agent({ model: provider, tools: [echo], maxToolCalls: 1 })
    const result = await agent.run("go")

    expect(result.status).toBe("max_steps")
    expect(result.error).toMatch(/maximum tool calls/)
  })

  it("detects repeated identical tool calls and nudges the model", async () => {
    const provider = mock([
      { toolCalls: [{ id: "c1", name: "echo", input: { value: 1 } }] },
      { toolCalls: [{ id: "c2", name: "echo", input: { value: 1 } }] },
      { text: "done" },
    ])
    const agent = new Agent({ model: provider, tools: [echo] })
    const result = await agent.run("go")

    expect(result.status).toBe("done")
    expect(provider.calls[2]?.messages.some((message) => message.content.includes("Repeated identical"))).toBe(true)
  })

  it("stops after a repeated call is ignored twice", async () => {
    const provider = mock(() => ({ toolCalls: [{ id: "c", name: "echo", input: { value: 1 } }] }))
    const agent = new Agent({ model: provider, tools: [echo] })
    const result = await agent.run("go")

    expect(result.status).toBe("error")
    expect(result.error).toMatch(/Repeated identical/)
  })

  it("emits typed events and records a trace", async () => {
    const provider = mock([{ toolCalls: [{ id: "c1", name: "echo", input: { value: "x" } }] }, { text: "finished" }])
    const agent = new Agent({ model: provider, tools: [echo] })
    const seen: string[] = []
    agent.onAny((event) => {
      seen.push(event.type)
    })

    const result = await agent.run("go")
    const text = printTrace(result, { write: false })

    expect(seen).toEqual(["step", "tool_call", "tool_result", "step", "message", "done"])
    expect(result.trace.map((event) => event.type)).toEqual(["step", "tool_call", "tool_result", "step", "message"])
    expect(text).toContain("run done")
    expect(text).toContain("tool_result")
  })

  it("streams the same run events", async () => {
    const provider = mock([{ text: "hello" }])
    const agent = new Agent({ model: provider })
    const types: string[] = []
    let final
    for await (const event of agent.stream("hi")) {
      types.push(event.type)
      if (event.type === "done") final = event.result
    }

    expect(types).toEqual(["step", "message", "done"])
    expect(final?.output).toBe("hello")
  })

  it("validates output and reports a failed run", async () => {
    const provider = mock([{ text: "bad" }])
    const agent = new Agent({ model: provider, outputValidator: (value) => value === "good" || "must be good" })
    const result = await agent.run("hi")

    expect(result.status).toBe("error")
    expect(result.error).toMatch(/must be good/)
  })

  it("validates input before calling the model", async () => {
    const generate = vi.fn()
    const provider = { name: "spy", generate }
    const agent = new Agent({ model: provider, inputValidator: () => "nope" })
    const result = await agent.run("hi")

    expect(result.status).toBe("error")
    expect(generate).not.toHaveBeenCalled()
  })
})
