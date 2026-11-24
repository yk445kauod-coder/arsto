import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { handleMcpMessage, runMcpServer } from "../src/mcpServer.js"

let directory: string | undefined
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

describe("Arsto MCP server", () => {
  it("initializes and lists build tools", async () => {
    const init = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
    expect(init).toMatchObject({ result: { serverInfo: { name: "arsto" }, capabilities: { tools: {} } } })
    const list = (await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as any
    const names = list.result.tools.map((tool: any) => tool.name)
    expect(names).toContain("arsto_run")
    expect(names).toContain("arsto_scaffold")
    expect(names).toContain("arsto_cloudflare_config")
  })

  it("returns the skill and manifest resources", async () => {
    const skill = (await handleMcpMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "arsto://skill" },
    })) as any
    expect(skill.result.contents[0].text).toContain("# Arsto skill")
    const manifest = (await handleMcpMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/read",
      params: { uri: "arsto://manifest" },
    })) as any
    expect(JSON.parse(manifest.result.contents[0].text).mcpServer.command).toBe("npx")
  })

  it("validates and runs an agent spec with a mock provider", async () => {
    const invalid = (await handleMcpMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "arsto_validate", arguments: { spec: { instructions: "" } } },
    })) as any
    expect(JSON.parse(invalid.result.content[0].text).ok).toBe(false)

    const run = (await handleMcpMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "arsto_run",
        arguments: { input: "hello", instructions: "Be brief", provider: "mock", mock: "hi" },
      },
    })) as any
    expect(JSON.parse(run.result.content[0].text)).toMatchObject({ output: "hi", status: "done" })
  })

  it("scaffolds a template", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-mcp-"))
    const response = (await handleMcpMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "arsto_scaffold", arguments: { template: "basic-agent", targetDir: directory } },
    })) as any
    expect(JSON.parse(response.result.content[0].text).files).toContain("agent.js")
    expect(await readFile(join(directory, "agent.js"), "utf8")).toContain("new Agent")
  })

  it("serves newline-delimited JSON over stdio", async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const chunks: string[] = []
    output.on("data", (chunk) => chunks.push(String(chunk)))
    const server = runMcpServer({ input, output, cwd: process.cwd() })
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) + "\n")
    input.end()
    await server
    expect(chunks.join("")).toContain('"result":{}')
  })
})
