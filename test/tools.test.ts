import { afterEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { executeTool } from "../src/tool.js"
import { calculator, datetime, httpFetch, readFile, webSearch, writeFile } from "../src/tools/index.js"

describe("calculator", () => {
  it("evaluates arithmetic without eval", async () => {
    const calc = calculator()
    await expect(executeTool(calc as never, { expression: "2 + 3 * 4" })).resolves.toMatchObject({
      ok: true,
      observation: "14",
    })
    await expect(executeTool(calc as never, { expression: "2^3^2" })).resolves.toMatchObject({
      ok: true,
      observation: "512",
    })
    await expect(executeTool(calc as never, { expression: "sqrt(9) + max(1, 4)" })).resolves.toMatchObject({
      ok: true,
      observation: "7",
    })
  })

  it("rejects code execution attempts and invalid math", async () => {
    const calc = calculator()
    for (const expression of ["process.exit(1)", "Math.PI", "1 / 0", "1 +"]) {
      const result = await executeTool(calc as never, { expression })
      expect(result.ok).toBe(false)
    }
  })
})

describe("datetime", () => {
  it("returns an ISO timestamp and a timezone rendering", async () => {
    const result = await executeTool(datetime() as never, { timezone: "UTC" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)).toMatchObject({ timezone: "UTC" })
    expect(JSON.parse(result.observation).iso).toMatch(/T.*Z$/)
  })

  it("rejects an invalid timezone", async () => {
    const result = await executeTool(datetime() as never, { timezone: "Mars/Olympus" })
    expect(result.ok).toBe(false)
  })
})

describe("httpFetch", () => {
  const response = (body = "hello") =>
    ({
      ok: true,
      status: 200,
      url: "https://example.com/",
      headers: new Headers({ "content-type": "text/plain" }),
      text: async () => body,
    }) as unknown as Response

  it("enforces the allowlist", async () => {
    const fetch = vi.fn(async () => response())
    const tool = httpFetch({ allowlist: ["example.com"], fetch: fetch as unknown as typeof globalThis.fetch })
    const ok = await executeTool(tool as never, { url: "https://example.com/a" })
    expect(ok.ok).toBe(true)
    expect(JSON.parse(ok.observation)).toMatchObject({ status: 200, body: "hello" })

    const blocked = await executeTool(tool as never, { url: "https://evil.com/" })
    expect(blocked.ok).toBe(false)
    expect(blocked.observation).toContain("allowlist")
  })

  it("blocks private hosts by default and allows an explicit one", async () => {
    const fetch = vi.fn(async () => response())
    const tool = httpFetch({ fetch: fetch as unknown as typeof globalThis.fetch })
    const blocked = await executeTool(tool as never, { url: "http://127.0.0.1:8080/" })
    expect(blocked.ok).toBe(false)

    const local = httpFetch({ allowlist: ["localhost"], fetch: fetch as unknown as typeof globalThis.fetch })
    const allowed = await executeTool(local as never, { url: "http://localhost:8080/" })
    expect(allowed.ok).toBe(true)
  })

  it("sends JSON bodies for POST requests", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.method).toBe("POST")
      expect(JSON.parse(String(init.body))).toEqual({ ok: true })
      return response("created")
    })
    const tool = httpFetch({ allowlist: ["example.com"], fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await executeTool(tool as never, { url: "https://example.com", method: "post", body: { ok: true } })
    expect(result.ok).toBe(true)
  })
})

describe("file tools", () => {
  let directory: string | undefined

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it("reads and writes inside the sandbox", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-tools-"))
    const write = writeFile({ baseDir: directory })
    const read = readFile({ baseDir: directory })
    const wrote = await executeTool(write as never, { path: "nested/file.txt", content: "hello" })
    expect(wrote.ok).toBe(true)
    const result = await executeTool(read as never, { path: "nested/file.txt" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)).toMatchObject({ content: "hello" })
  })

  it("rejects paths that escape the sandbox", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-tools-"))
    const read = readFile({ baseDir: directory })
    const result = await executeTool(read as never, { path: "../../etc/passwd" })
    expect(result.ok).toBe(false)
    expect(result.observation).toContain("escapes")
  })
})

describe("webSearch", () => {
  it("uses the supplied implementation and applies the limit", async () => {
    const search = vi.fn(async () => [
      { title: "A", url: "https://a.test", snippet: "a" },
      { title: "B", url: "https://b.test", snippet: "b" },
    ])
    const tool = webSearch({ search })
    const result = await executeTool(tool as never, { query: "arsto", limit: 1 })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)).toHaveLength(1)
    expect(search).toHaveBeenCalledWith("arsto", expect.objectContaining({ limit: 1 }))
  })
})
