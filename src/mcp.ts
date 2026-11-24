import { makeId } from "./types.js"
import { tool, type ToolDefinition } from "./tool.js"
import type { JSONSchema } from "./types.js"

export interface MCPTool {
  name: string
  description?: string
  inputSchema?: JSONSchema
}

export interface MCPToolResult {
  content: { type: string; text?: string; [key: string]: unknown }[]
  isError?: boolean
}

export interface MCPClientOptions {
  url: string
  headers?: Record<string, string>
  name?: string
  version?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

/**
 * Minimal MCP client over Streamable HTTP. Works in Node, browsers and
 * Cloudflare Workers. Supports initialize, tools/list and tools/call.
 */
export class MCPClient {
  readonly name: string
  private readonly url: string
  private readonly headers: Record<string, string>
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch
  private sessionId?: string
  private nextId = 1
  private tools?: MCPTool[]

  constructor(options: MCPClientOptions) {
    this.url = options.url
    this.name = options.name ?? "mcp"
    this.headers = options.headers ?? {}
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.fetchImpl = options.fetch ?? globalThis.fetch
    if (typeof this.fetchImpl !== "function") throw new Error("MCPClient requires fetch()")
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "arsto", version: "0.1.0" },
    })
    await this.notify("notifications/initialized")
  }

  async listTools(): Promise<MCPTool[]> {
    const result = (await this.request("tools/list", {})) as { tools?: MCPTool[] }
    this.tools = result.tools ?? []
    return this.tools
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<MCPToolResult> {
    return (await this.request("tools/call", { name, arguments: args })) as MCPToolResult
  }

  /** Every MCP tool as a normal Arsto ToolDefinition. */
  async asTools(): Promise<ToolDefinition[]> {
    const tools = this.tools ?? (await this.listTools())
    return tools.map((remote) =>
      tool({
        name: `mcp_${safe(this.name)}_${safe(remote.name)}`,
        description: remote.description ?? `MCP tool ${remote.name} from ${this.name}`,
        inputJsonSchema: remote.inputSchema ?? { type: "object" },
        permissions: { action: "mcp", resource: remote.name },
        metadata: { mcp: { server: this.name, tool: remote.name } },
        run: async (input: Record<string, unknown>) => {
          const result = await this.callTool(remote.name, input)
          const text = result.content
            .filter((part) => part.type === "text" && typeof part.text === "string")
            .map((part) => part.text)
            .join("\n")
          if (result.isError) throw new Error(text || `MCP tool ${remote.name} failed`)
          return text || result.content
        },
      }),
    )
  }

  private async notify(method: string, params?: unknown): Promise<void> {
    await this.post({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) })
  }

  private async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++
    const response = await this.post({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })
    if (!response) throw new Error(`MCP ${method} returned no response`)
    const message = Array.isArray(response) ? response.find((item) => item?.id === id) : response
    if (message?.error)
      throw new Error(`MCP ${method} failed: ${message.error.message ?? JSON.stringify(message.error)}`)
    return message?.result
  }

  private async post(body: unknown): Promise<any> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error("MCP request timed out")), this.timeoutMs)
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
          ...this.headers,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      const session = response.headers.get("mcp-session-id")
      if (session) this.sessionId = session
      const text = await response.text()
      if (!response.ok) throw new Error(`MCP HTTP ${response.status}: ${text.slice(0, 500)}`)
      if (!text.trim()) return undefined
      const contentType = response.headers.get("content-type") ?? ""
      if (contentType.includes("text/event-stream")) return parseSse(text)
      return JSON.parse(text)
    } finally {
      clearTimeout(timer)
    }
  }
}

function parseSse(text: string): unknown {
  const messages: unknown[] = []
  for (const block of text.split(/\n\n+/)) {
    const data = block
      .split(/\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n")
    if (!data) continue
    try {
      messages.push(JSON.parse(data))
    } catch {
      // Ignore non-JSON events such as comments/keepalives.
    }
  }
  return messages.length === 1 ? messages[0] : messages
}

function safe(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_|_$/g, "") || "tool"
  )
}

export function mcp(options: MCPClientOptions): MCPClient {
  return new MCPClient(options)
}

/** Connect, initialize and return all remote tools. */
export async function mcpTools(options: MCPClientOptions): Promise<ToolDefinition[]> {
  const client = new MCPClient(options)
  await client.initialize()
  return client.asTools()
}

export type { ToolDefinition }
export { makeId }
