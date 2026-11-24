import { describe, expect, it, vi } from "vitest"
import {
  MemoryCredentials,
  connectedAppsTool,
  connectorTools,
  httpConnector,
  slackConnector,
  githubConnector,
  webhookConnector,
} from "../src/integrations.js"
import { executeTool } from "../src/tool.js"

describe("connectors", () => {
  it("turns connector actions into tools", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: 200 })))
    const tools = connectorTools(slackConnector({ token: "x" }), { fetch: fetch as unknown as typeof globalThis.fetch })
    expect(tools.map((tool) => tool.name)).toEqual(["slack_postMessage", "slack_listChannels"])
    const result = await executeTool(tools[0]!, { channel: "#dev", text: "hello" })
    expect(result.ok).toBe(true)
    expect(fetch).toHaveBeenCalledWith("https://slack.com/api/chat.postMessage", expect.anything())
  })

  it("uses a credential store for GitHub", async () => {
    const credentials = new MemoryCredentials({ github_token: "token" })
    const fetch = vi.fn(async () => new Response(JSON.stringify({ number: 7 })))
    const tools = connectorTools(githubConnector(), { credentials, fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await executeTool(tools[0]!, { owner: "acme", repo: "app", title: "Bug" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)).toMatchObject({ number: 7 })
  })

  it("supports generic HTTP and webhooks", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    const http = connectorTools(httpConnector({ baseURL: "https://api.test", credential: "api_key" }), {
      credentials: new MemoryCredentials({ api_key: "k" }),
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    const result = await executeTool(http[0]!, { method: "POST", path: "/items", body: { name: "x" } })
    expect(JSON.parse(result.observation)).toMatchObject({ status: 200, body: { ok: true } })

    const webhook = connectorTools(webhookConnector(), { fetch: fetch as unknown as typeof globalThis.fetch })
    expect((await executeTool(webhook[0]!, { url: "https://hook.test", payload: { a: 1 } })).ok).toBe(true)
  })
})

describe("connectedAppsTool", () => {
  it("calls a connected app with its stored base URL and token", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: "page" }), { headers: { "content-type": "application/json" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const tool = connectedAppsTool(
      new MemoryCredentials({ notion_base_url: "https://api.notion.test/v1", notion_token: "secret" }),
    )
    const result = await executeTool(tool, { app: "notion", method: "GET", path: "/pages" })
    expect(JSON.parse(result.observation)).toMatchObject({ status: 200, ok: true, body: { id: "page" } })
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.notion.test/v1/pages",
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer secret" }) }),
    )
    vi.unstubAllGlobals()
  })
})
