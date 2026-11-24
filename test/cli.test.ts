import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findAgent, scaffold } from "../src/cli/index.js"

describe("cli", () => {
  let directory: string | undefined

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it("scaffolds a starter agent without overwriting", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-cli-"))
    const file = await scaffold(directory)
    expect(await readFile(file, "utf8")).toContain("openaiCompatible")
    await expect(scaffold(directory)).rejects.toThrow(/already exists/)
  })

  it("finds an agent exported as default", () => {
    const fake = { name: "x", run: async () => ({}) }
    expect(findAgent({ default: fake })).toBe(fake)
  })

  it("rejects modules without an agent", () => {
    expect(() => findAgent({ x: 1 })).toThrow(/could not find/)
  })
})
