import { describe, expect, it, vi } from "vitest"
import { MCPClient, mcpTools } from "../src/mcp.js"
import { executeTool } from "../src/tool.js"

function json(value: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  })
}

describe("MCP client", () => {
  it("initializes, lists tools and calls them over Streamable HTTP", async () => {
    const requests: { body: any; headers: Headers }[] = []
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      requests.push({ body, headers: new Headers(init.headers) })
      if (body.method === "initialize")
        return json(
          { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", capabilities: {} } },
          { "mcp-session-id": "session-1" },
        )
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 })
      if (body.method === "tools/list")
        return new Response(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "echo",
                  description: "Echo text",
                  inputSchema: { type: "object", properties: { text: { type: "string" } } },
                },
              ],
            },
          })}\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        )
      if (body.method === "tools/call")
        return json({
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: `echo:${body.params.arguments.text}` }] },
        })
      throw new Error(`unexpected method ${body.method}`)
    })

    const client = new MCPClient({
      url: "https://mcp.test",
      name: "test",
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    await client.initialize()
    const tools = await client.asTools()
    expect(tools).toHaveLength(1)
    expect(tools[0]?.name).toBe("mcp_test_echo")
    expect(requests.find((request) => request.body.method === "tools/list")?.headers.get("mcp-session-id")).toBe(
      "session-1",
    )

    const result = await executeTool(tools[0]!, { text: "hi" })
    expect(result.ok).toBe(true)
    expect(result.observation).toBe("echo:hi")
  })

  it("mcpTools connects and returns ready tools", async () => {
    let initialized = false
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      if (body.method === "initialize") {
        initialized = true
        return json({ jsonrpc: "2.0", id: body.id, result: {} })
      }
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 })
      if (body.method === "tools/list")
        return json({
          jsonrpc: "2.0",
          id: body.id,
          result: { tools: [{ name: "ping", inputSchema: { type: "object" } }] },
        })
      throw new Error("unexpected")
    })
    const tools = await mcpTools({ url: "https://mcp.test", fetch: fetch as unknown as typeof globalThis.fetch })
    expect(initialized).toBe(true)
    expect(tools[0]?.name).toBe("mcp_mcp_ping")
  })

  it("reports JSON-RPC errors", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      return json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "nope" } })
    })
    const client = new MCPClient({ url: "https://mcp.test", fetch: fetch as unknown as typeof globalThis.fetch })
    await expect(client.initialize()).rejects.toThrow(/MCP initialize failed: nope/)
  })
})
