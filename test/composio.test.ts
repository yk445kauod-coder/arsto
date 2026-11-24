import { describe, expect, it, vi } from "vitest"
import { composio, composioTools } from "../src/composio.js"
import { executeTool } from "../src/tool.js"

function json(value: unknown) {
  return new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } })
}

describe("Composio sessions", () => {
  it("creates a session, paginates tools, and executes through the session", async () => {
    const fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const path = String(url)
      if (path.endsWith("/tool_router/session")) return json({ session_id: "sess_1", mcp: { url: "https://mcp.test" } })
      if (path.includes("/tools") && !path.includes("cursor=")) {
        return json({
          items: [
            {
              slug: "GITHUB_CREATE_ISSUE",
              description: "Create an issue",
              toolkit: { slug: "github" },
              input_parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
            },
          ],
          next_cursor: "next",
        })
      }
      if (path.includes("/tools") && path.includes("cursor=next"))
        return json({
          items: [{ slug: "SLACK_SEND_MESSAGE", description: "Send a message", input_parameters: { type: "object" } }],
        })
      if (path.endsWith("/execute")) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          tool_slug: "GITHUB_CREATE_ISSUE",
          arguments: { title: "Bug" },
        })
        return json({ data: { number: 7 }, resultType: "completed", logId: "log_1" })
      }
      throw new Error(`unexpected ${path}`)
    })
    const client = composio({ apiKey: "key", userId: "user-1", fetch: fetch as unknown as typeof globalThis.fetch })
    const session = await client.session()
    expect(session.session_id).toBe("sess_1")
    const tools = await composioTools({
      apiKey: "key",
      userId: "user-1",
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    expect(tools.map((tool) => tool.name)).toEqual(["GITHUB_CREATE_ISSUE", "SLACK_SEND_MESSAGE"])
    const result = await executeTool(tools[0]!, { title: "Bug" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)).toMatchObject({ number: 7 })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("sess_1/execute"),
      expect.objectContaining({
        headers: expect.objectContaining({ "x-api-key": "key" }),
      }),
    )
  })

  it("searches tools with the Composio meta tool", async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      if (String(url).endsWith("/tool_router/session")) return json({ session_id: "sess_2" })
      return json({ data: { tools: [] } })
    })
    const client = composio({ apiKey: "key", userId: "u", fetch: fetch as unknown as typeof globalThis.fetch })
    await client.search("send an email")
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/execute_meta"), expect.anything())
  })
})

describe("Composio catalog", () => {
  it("maps toolkit pages with logos and auth schemes", async () => {
    const fetch = vi.fn(async (url: string | URL) => {
      if (String(url).includes("/toolkits"))
        return json({
          items: [
            {
              slug: "notion",
              name: "Notion",
              meta: {
                description: "Docs",
                logo: "https://logo.test/notion.png",
                categories: [{ name: "Productivity" }],
              },
              auth_schemes: [{ mode: "OAUTH2" }],
            },
          ],
        })
      return json({})
    })
    const client = composio({ apiKey: "key", userId: "u", fetch: fetch as unknown as typeof globalThis.fetch })
    const toolkits = await client.toolkits()
    expect(toolkits[0]).toMatchObject({
      slug: "notion",
      name: "Notion",
      logo: "https://logo.test/notion.png",
      authSchemes: ["OAUTH2"],
    })
  })
})
