import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { inMemory, jsonFile, localStorage, shortTerm, storeMemory, summary } from "../src/memory/index.js"
import { mock } from "../src/providers/index.js"
import type { Message } from "../src/types.js"

const message = (role: Message["role"], content: string): Message => ({ role, content })

describe("shortTerm memory", () => {
  it("trims to maxMessages while preserving system messages", async () => {
    const memory = shortTerm({
      maxMessages: 3,
      initial: [
        message("system", "be nice"),
        message("user", "1"),
        message("assistant", "2"),
        message("user", "3"),
        message("assistant", "4"),
      ],
    })
    const messages = await memory.get()
    expect(messages[0]).toMatchObject({ role: "system", content: "be nice" })
    expect(messages).toHaveLength(4)
    expect(messages.at(-1)?.content).toBe("4")
  })

  it("trims by token estimate", async () => {
    const memory = shortTerm({ maxTokens: 10, maxMessages: 100 })
    for (let index = 0; index < 10; index++) await memory.add(message("user", `message number ${index} with words`))
    const messages = await memory.get()
    expect(messages.length).toBeLessThan(10)
    expect(messages.at(-1)?.content).toContain("9")
  })

  it("can load and persist through a store", async () => {
    const store = inMemory({ chat: [message("user", "old")] })
    const memory = shortTerm({ store, key: "chat" })
    expect(await memory.get()).toEqual([{ role: "user", content: "old" }])
    await memory.add(message("assistant", "new"))
    expect(await store.load("chat")).toHaveLength(2)
    await memory.clear()
    expect(await store.load("chat")).toEqual([])
  })
})

describe("summary memory", () => {
  it("summarizes old turns and keeps recent turns verbatim", async () => {
    const provider = mock([{ text: "- earlier decision: use Cairo" }], { repeatLast: true })
    const memory = summary({ model: provider, maxTokens: 5, keepRecent: 2 })
    for (const text of ["one long message", "two long message", "three long message", "four long message"]) {
      await memory.add(message("user", text))
    }
    const messages = await memory.get()
    expect(provider.calls.length).toBeGreaterThan(0)
    expect(messages[0]).toMatchObject({ role: "system" })
    expect(messages[0]?.content).toContain("use Cairo")
    expect(messages.at(-1)?.content).toBe("four long message")
  })

  it("does not summarize a short conversation", async () => {
    const provider = mock([{ text: "unused" }])
    const memory = summary({ model: provider, maxTokens: 1000 })
    await memory.add(message("user", "hello"))
    expect(await memory.get()).toHaveLength(1)
    expect(provider.calls).toHaveLength(0)
  })
})

describe("stores", () => {
  let directory: string | undefined

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it("round-trips through the JSON file store", async () => {
    directory = await mkdtemp(join(tmpdir(), "arsto-"))
    const store = jsonFile(directory)
    const messages = [message("user", "hello"), message("assistant", "hi")]
    await store.save("chat/one", messages)
    expect(await store.load("chat/one")).toEqual(messages)
    if (store.delete) await store.delete("chat/one")
    expect(await store.load("chat/one")).toEqual([])
  })

  it("round-trips through localStorage", () => {
    const values = new Map<string, string>()
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    })
    const store = localStorage("test")
    store.save("chat", [message("user", "hello")])
    expect(store.load("chat")).toHaveLength(1)
    expect(values.has("test:chat")).toBe(true)
  })

  it("wraps a store as memory", async () => {
    const store = inMemory()
    const memory = storeMemory(store, "chat", { maxMessages: 2 })
    await memory.add(message("user", "1"))
    await memory.add(message("user", "2"))
    await memory.add(message("user", "3"))
    expect(await memory.get()).toHaveLength(2)
  })
})
