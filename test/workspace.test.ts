import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Agent, permissions, tool } from "../src/index.js"
import { executeTool } from "../src/tool.js"
import { MemoryWorkspace, nodeWorkspace, shellTool, workspaceTools } from "../src/workspace/index.js"
import { mock } from "../src/providers/index.js"

describe("MemoryWorkspace", () => {
  it("reads, writes, edits, lists and removes files", async () => {
    const ws = new MemoryWorkspace({ "src/a.ts": "const a = 1" })
    await ws.write("src/nested/b.txt", "hello")
    expect(await ws.read("src/nested/b.txt")).toBe("hello")
    await ws.edit("src/a.ts", "1", "2")
    expect(await ws.read("src/a.ts")).toBe("const a = 2")
    expect(await ws.list("src")).toHaveLength(2)
    expect(await ws.exists("src/a.ts")).toBe(true)
    await ws.remove("src/a.ts")
    expect(await ws.exists("src/a.ts")).toBe(false)
  })

  it("rejects path escapes", async () => {
    const ws = new MemoryWorkspace()
    await expect(ws.read("../../etc/passwd")).rejects.toThrow(/escapes/)
  })
})

describe("workspaceTools", () => {
  it("exposes Claude-Code-style file tools", async () => {
    const ws = new MemoryWorkspace()
    const tools = workspaceTools(ws)
    expect(tools.map((item) => item.name)).toEqual([
      "read_file",
      "write_file",
      "edit_file",
      "list_files",
      "delete_file",
      "search_files",
    ])

    const writeTool = tools.find((item) => item.name === "write_file")!
    const readTool = tools.find((item) => item.name === "read_file")!
    await executeTool(writeTool, { path: "notes.txt", content: "hello world" })
    expect((await executeTool(readTool, { path: "notes.txt" })).observation).toBe("hello world")
  })

  it("searches file contents with line numbers", async () => {
    const ws = new MemoryWorkspace({ "a.txt": "one\ntwo\nthree", "b.txt": "TWO" })
    const search = workspaceTools(ws).find((item) => item.name === "search_files")!
    const result = await executeTool(search, { query: "two" })
    expect(JSON.parse(result.observation).matches).toEqual([
      { path: "a.txt", line: 2, text: "two" },
      { path: "b.txt", line: 1, text: "TWO" },
    ])
  })
})

describe("nodeWorkspace", () => {
  let directory: string | undefined
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it("operates on a sandboxed real directory", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-ws-"))
    const ws = nodeWorkspace(directory)
    await ws.write("src/a.txt", "hello")
    expect(await ws.read("src/a.txt")).toBe("hello")
    expect((await ws.list()).some((entry) => entry.path === "src/a.txt")).toBe(true)
    await expect(ws.read("../outside")).rejects.toThrow(/escapes/)
  })
})

describe("shellTool", () => {
  let directory: string | undefined
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it("runs a command in the workspace", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-shell-"))
    const result = await executeTool(shellTool({ cwd: directory }), { command: "printf hi" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation).stdout).toBe("hi")
  })
})

describe("permissions", () => {
  const read = tool({
    name: "read_secret",
    description: "Read a file",
    input: { path: "string" },
    permissions: { action: "read", resource: ({ path }: { path: string }) => path },
    run: () => "secret",
  })

  function agentWith(params: {
    permissionPolicy?: ReturnType<typeof permissions>
    approval?: string | (() => boolean)
  }) {
    return new Agent({
      model: mock([
        { toolCalls: [{ id: "c1", name: "read_secret", input: { path: "secret.txt" } }] },
        { text: "done" },
      ]),
      tools: [read],
      ...(params.permissionPolicy ? { permissions: params.permissionPolicy } : {}),
      ...(params.approval ? { requireApproval: params.approval } : {}),
    })
  }

  it("denies matching rules", async () => {
    const agent = agentWith({
      permissionPolicy: permissions(
        [
          { action: "read", effect: "allow" },
          { action: "read", resource: "**/secret.txt", effect: "deny" },
        ],
        { defaultEffect: "deny" },
      ),
    })
    const result = await agent.run("go")
    expect(result.output).toBe("done")
    expect(result.trace.some((event) => JSON.stringify(event).includes("permission policy"))).toBe(true)
  })

  it("requires an approval hook for ask rules", async () => {
    const denied = await agentWith({ permissionPolicy: permissions([{ action: "read", effect: "ask" }]) }).run("go")
    expect(denied.output).toBe("done")

    const allowed = await agentWith({
      permissionPolicy: permissions([{ action: "read", effect: "ask" }]),
      approval: () => true,
    }).run("go")
    expect(allowed.status).toBe("done")
  })

  it("does not deny unrelated tools when approving one name", async () => {
    const result = await agentWith({ approval: "some_other_tool" }).run("go")
    expect(result.status).toBe("done")
    expect(result.toolCalls).toBe(1)
  })
})
