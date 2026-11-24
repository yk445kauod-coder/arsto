import { afterEach, describe, expect, it } from "vitest"
import { Agent } from "../src/agent.js"
import { mock } from "../src/providers/index.js"
import { createServer, type RunningServer } from "../src/server/index.js"
import { Workflow, transform } from "../src/workflow/index.js"

let running: RunningServer | undefined
afterEach(async () => {
  if (running) await running.close()
  running = undefined
})

describe("self-hosted server", () => {
  it("serves agents, sessions, streams and workflows", async () => {
    running = await createServer({
      port: 0,
      agents: {
        helper: new Agent({ model: mock([{ text: "hello" }, { text: "again" }]) }),
      },
      workflows: {
        double: new Workflow({ nodes: [transform("double", (input) => Number(input) * 2)], edges: [] }),
      },
    })
    const page = await fetch(`${running.url}/`)
    expect(await page.text()).toContain("Make something")
    const health = await fetch(`${running.url}/health`)
    expect(await health.json()).toMatchObject({ ok: true, agents: ["helper"], workflows: ["double"] })

    const integrations = await fetch(`${running.url}/v1/integrations`)
    expect(await integrations.json()).toMatchObject({
      connectors: expect.arrayContaining(["composio"]),
      composio: { configured: false },
    })

    const run = await fetch(`${running.url}/v1/agents/helper/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "hi", sessionId: "s1" }),
    })
    expect(await run.json()).toMatchObject({ output: "hello", status: "done" })

    const history = await fetch(`${running.url}/v1/sessions/s1/history`)
    expect((await history.json()).messages).toHaveLength(2)

    const stream = await fetch(`${running.url}/v1/agents/helper/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "hi again" }),
    })
    const text = await stream.text()
    expect(text).toContain('"type":"done"')

    const workflow = await fetch(`${running.url}/v1/workflows/double/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "21" }),
    })
    expect(await workflow.json()).toMatchObject({ output: 42 })
  })

  it("enforces an optional bearer token", async () => {
    running = await createServer({
      port: 0,
      authToken: "secret",
      agents: { helper: new Agent({ model: mock([{ text: "ok" }]) }) },
    })
    const denied = await fetch(`${running.url}/health`)
    expect(denied.status).toBe(401)
    const allowed = await fetch(`${running.url}/health`, { headers: { authorization: "Bearer secret" } })
    expect(allowed.status).toBe(200)
  })
})

describe("GUI agent builder", () => {
  it("creates and runs an agent with the server provider", async () => {
    running = await createServer({ port: 0, provider: mock([{ text: "created" }]) })
    const created = await fetch(`${running.url}/v1/agents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "builder-test", instructions: "Be useful", tools: ["calculator"] }),
    })
    expect(await created.json()).toMatchObject({ name: "builder-test" })

    const info = await fetch(`${running.url}/v1/agents/builder-test`)
    expect(await info.json()).toMatchObject({ name: "builder-test", tools: ["calculator"] })

    const result = await fetch(`${running.url}/v1/agents/builder-test/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "hello" }),
    })
    expect(await result.json()).toMatchObject({ output: "created" })
  })
})
