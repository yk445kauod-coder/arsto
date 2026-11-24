import { describe, expect, it } from "vitest"
import { Agent } from "../src/agent.js"
import {
  AgentSession,
  DurableWorkspace,
  configureCloudflare,
  createWorker,
  type DurableObjectStorageLike,
  type WorkerEnv,
} from "../src/cloudflare/index.js"
import { mock } from "../src/providers/index.js"
import { Workflow, transform } from "../src/workflow/index.js"

class FakeStorage implements DurableObjectStorageLike {
  readonly values = new Map<string, unknown>()
  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined
  }
  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.values.set(key, value)
  }
  async delete(key: string): Promise<boolean> {
    return this.values.delete(key)
  }
  async list<T = unknown>(options: { prefix?: string } = {}): Promise<Map<string, T>> {
    const result = new Map<string, T>()
    for (const [key, value] of this.values)
      if (!options.prefix || key.startsWith(options.prefix)) result.set(key, value as T)
    return result
  }
}

function setup() {
  const storage = new FakeStorage()
  const state = { storage, id: { toString: () => "session-1" } }
  const env = { AGENT_SESSIONS: undefined } as unknown as WorkerEnv
  configureCloudflare({
    createAgent: () =>
      new Agent({
        name: "edge",
        model: mock([{ text: "first answer" }, { text: "second answer" }]),
      }),
  })
  const session = new AgentSession(state, env)
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (request: Request) => session.fetch(request) }),
  }
  env.AGENT_SESSIONS = namespace
  return { storage, state, env, session }
}

describe("Cloudflare adapter", () => {
  it("serves health and runs durable sessions", async () => {
    const { env } = setup()
    const worker = createWorker()

    const page = await worker.fetch(new Request("https://worker.test/"), env)
    expect(await page.text()).toContain("Make something")

    const health = await worker.fetch(new Request("https://worker.test/health"), env)
    expect(await health.json()).toMatchObject({ ok: true, runtime: "cloudflare-workers" })

    const first = await worker.fetch(
      new Request("https://worker.test/v1/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "hello", sessionId: "chat-1" }),
      }),
      env,
    )
    expect(await first.json()).toMatchObject({ output: "first answer", status: "done" })

    const history = await worker.fetch(new Request("https://worker.test/v1/sessions/chat-1/history"), env)
    expect((await history.json()).messages).toHaveLength(2)
  })

  it("runs registered workflows at the edge", async () => {
    const { env } = setup()
    const worker = createWorker({
      workflows: {
        double: new Workflow({
          nodes: [transform("double", (input) => Number(input) * 2)],
          edges: [],
        }),
      },
    })
    const response = await worker.fetch(
      new Request("https://worker.test/v1/workflows/double", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "21" }),
      }),
      env,
    )
    expect(await response.json()).toMatchObject({ status: "done", output: 42 })
  })

  it("persists workspace files in Durable Object storage", async () => {
    const { storage } = setup()
    const workspace = new DurableWorkspace(storage)
    await workspace.write("notes/a.txt", "hello")
    expect(await workspace.read("notes/a.txt")).toBe("hello")
    expect(await workspace.list("notes")).toHaveLength(1)
  })
})

describe("Cloudflare GUI routes", () => {
  it("lists agents and streams SSE events", async () => {
    const { env } = setup()
    const worker = createWorker()
    const agents = await worker.fetch(new Request("https://worker.test/v1/agents"), env)
    expect(await agents.json()).toMatchObject({ agents: ["arsto"] })

    const integrations = await worker.fetch(new Request("https://worker.test/v1/integrations"), env)
    expect(await integrations.json()).toMatchObject({
      connectors: expect.arrayContaining(["composio"]),
      composio: { configured: false },
    })

    const response = await worker.fetch(
      new Request("https://worker.test/v1/agents/arsto/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "hello" }),
      }),
      env,
    )
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    const text = await response.text()
    expect(text).toContain('"type":"done"')
    expect(text).toContain("first answer")
  })
})
