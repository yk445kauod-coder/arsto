import { describe, expect, it } from "vitest"
import { Agent, Context, Team, handoff, tool } from "../src/index.js"
import { mock } from "../src/providers/index.js"

const lastUser = (request: { messages: Array<{ role: string; content: string }> }) =>
  [...request.messages].reverse().find((message) => message.role === "user")?.content ?? ""

describe("handoff", () => {
  it("transfers control to another agent and returns its answer", async () => {
    const workerProvider = mock([{ text: "worker answer" }])
    const worker = new Agent({ name: "worker", model: workerProvider })
    const leadProvider = mock([
      { toolCalls: [{ id: "h1", name: "handoff_to_worker", input: { task: "do the research" } }] },
    ])
    const lead = new Agent({ name: "lead", model: leadProvider, tools: [handoff(worker)] })

    const result = await lead.run("start")

    expect(result.status).toBe("done")
    expect(result.output).toBe("worker answer")
    expect(result.toolCalls).toBe(1)
    expect(workerProvider.calls).toHaveLength(1)
    expect(workerProvider.calls[0]?.messages.at(-1)?.content).toBe("do the research")
  })
})

describe("Team modes", () => {
  it("runs a sequential pipeline", async () => {
    const first = new Agent({ name: "first", model: mock((request) => ({ text: `first(${lastUser(request)})` })) })
    const second = new Agent({ name: "second", model: mock((request) => ({ text: `second(${lastUser(request)})` })) })
    const team = new Team({ agents: [first, second], mode: "sequential" })

    const result = await team.run("task")

    expect(result.status).toBe("done")
    expect(result.output).toBe("second(first(task))")
    expect(result.runs).toHaveLength(2)
  })

  it("fans out in parallel and merges both answers", async () => {
    const one = new Agent({ name: "one", model: mock((request) => ({ text: `one:${lastUser(request)}` })) })
    const two = new Agent({ name: "two", model: mock((request) => ({ text: `two:${lastUser(request)}` })) })
    const team = new Team({ agents: [one, two], mode: "parallel" })

    const result = await team.run("task")

    expect(result.status).toBe("done")
    expect(result.output).toContain("one:task")
    expect(result.output).toContain("two:task")
    expect(result.runs).toHaveLength(2)
  })

  it("lets a supervisor delegate to two workers and aggregate", async () => {
    const workerOne = new Agent({ name: "worker1", model: mock((request) => ({ text: `w1(${lastUser(request)})` })) })
    const workerTwo = new Agent({ name: "worker2", model: mock((request) => ({ text: `w2(${lastUser(request)})` })) })
    const lead = new Agent({
      name: "lead",
      model: mock([
        {
          toolCalls: [
            { id: "d1", name: "delegate_to_worker1", input: { task: "part one" } },
            { id: "d2", name: "delegate_to_worker2", input: { task: "part two" } },
          ],
        },
        { text: "combined: w1(part one) + w2(part two)" },
      ]),
    })
    const team = new Team({ agents: [lead, workerOne, workerTwo], mode: "supervisor" })

    const result = await team.run("big task")

    expect(result.status).toBe("done")
    expect(result.output).toContain("combined")
    expect(result.runs).toHaveLength(3)
  })

  it("shares a writable context (blackboard) across agents", async () => {
    const remember = tool({
      name: "remember",
      description: "Store a fact on the blackboard",
      input: { fact: "string" },
      run: ({ fact }, context) => {
        context.shared?.set("fact", fact)
        return "stored"
      },
    })
    const worker = new Agent({
      name: "worker",
      model: mock([{ toolCalls: [{ id: "r1", name: "remember", input: { fact: "42" } }] }, { text: "done" }]),
      tools: [remember],
    })
    const team = new Team({ agents: [worker], mode: "sequential" })
    const result = await team.run("remember")

    expect(result.context.fact).toBe("42")
  })

  it("supports a Context passed directly to an agent", async () => {
    const context = new Context({ user: "Ada" })
    const provider = mock([{ text: "ok" }])
    const agent = new Agent({ name: "ctx", model: provider, context })
    await agent.run("hi")
    expect(provider.calls[0]?.messages[0]?.content).toContain('"user": "Ada"')
  })
})
