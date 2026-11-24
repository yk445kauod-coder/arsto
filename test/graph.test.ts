import { describe, expect, it } from "vitest"
import { END, StateGraph, interrupt, memoryCheckpointer } from "../src/graph/index.js"

interface State {
  count: number
  log: string[]
  approved?: boolean
}

describe("StateGraph", () => {
  it("runs a stateful graph and merges updates", async () => {
    const graph = new StateGraph<State>({
      reducers: { log: (current, update) => [...current, ...update] },
    })
      .addNode("start", () => ({ count: 0, log: ["start"] }))
      .addNode("add", (state) => ({ count: state.count + 2, log: ["add"] }))
      .addNode("double", (state) => ({ count: state.count * 2, log: ["double"] }))
      .addEdge("start", "add")
      .addEdge("add", "double")
      .addEdge("double", END)
      .compile()

    const result = await graph.invoke({ count: 0, log: [] }, { threadId: "t1" })
    expect(result.status).toBe("done")
    expect(result.state).toMatchObject({ count: 4, log: ["start", "add", "double"] })
    expect(await graph.getState("t1")).toMatchObject({ status: "done" })
  })

  it("routes with a conditional edge", async () => {
    const graph = new StateGraph<State>()
      .addNode("start", () => ({ count: 10, log: [] }))
      .addNode("big", () => ({ log: ["big"] }))
      .addNode("small", () => ({ log: ["small"] }))
      .addConditionalEdge("start", (state) => (state.count > 5 ? "big" : "small"))
      .addEdge("big", END)
      .addEdge("small", END)
      .compile()

    const result = await graph.invoke({ count: 0, log: [] })
    expect(result.state.log).toEqual(["big"])
  })

  it("supports cycles with a max-step guard", async () => {
    const graph = new StateGraph<State>()
      .addNode("increment", (state) => ({ count: state.count + 1, log: [] }))
      .addEdge("increment", "increment")
      .compile({ maxSteps: 3 })

    const result = await graph.invoke({ count: 0, log: [] })
    expect(result.status).toBe("max_steps")
    expect(result.state.count).toBe(3)
  })

  it("pauses for human input and resumes the same node", async () => {
    const graph = new StateGraph<State>()
      .addNode("ask", (state, context) => {
        if (!state.approved) interrupt({ question: "approve?", resume: context.resume })
        return { log: ["approved"] }
      })
      .addEdge("ask", END)
      .compile()

    const first = await graph.invoke({ count: 0, log: [] }, { threadId: "human" })
    expect(first.status).toBe("interrupted")
    expect(first.interrupt).toMatchObject({ question: "approve?" })

    const resumed = await graph.resume("human", { approved: true })
    expect(resumed.status).toBe("done")
    expect(resumed.state.log).toEqual(["approved"])
  })

  it("exposes checkpoint history", async () => {
    const checkpointer = memoryCheckpointer<State>()
    const graph = new StateGraph<State>()
      .addNode("a", () => ({ count: 1, log: ["a"] }))
      .addNode("b", () => ({ count: 2, log: ["b"] }))
      .addEdge("a", "b")
      .addEdge("b", END)
      .compile({ checkpointer })

    await graph.invoke({ count: 0, log: [] }, { threadId: "history" })
    expect((await graph.history("history")).length).toBeGreaterThanOrEqual(2)
  })
})
