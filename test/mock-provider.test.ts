import { describe, expect, it } from "vitest"
import { mock } from "../src/providers/index.js"

describe("mock provider", () => {
  it("returns scripted responses in order and records requests", async () => {
    const provider = mock([
      { text: "first", usage: { inputTokens: 3, outputTokens: 1 } },
      { text: "second", toolCalls: [{ id: "call_1", name: "ping", input: { ok: true } }] },
    ])

    const request = { messages: [{ role: "user" as const, content: "hello" }], tools: [] }
    await expect(provider.generate(request)).resolves.toMatchObject({ text: "first" })
    await expect(provider.generate(request)).resolves.toMatchObject({
      text: "second",
      toolCalls: [{ id: "call_1", name: "ping", input: { ok: true } }],
    })
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[0]?.messages[0]?.content).toBe("hello")
  })

  it("can be driven by a handler", async () => {
    const provider = mock((_request, index) => ({ text: `turn ${index}` }))
    await expect(provider.generate({ messages: [], tools: [] })).resolves.toMatchObject({ text: "turn 0" })
    await expect(provider.generate({ messages: [], tools: [] })).resolves.toMatchObject({ text: "turn 1" })
  })

  it("fails when exhausted instead of inventing a response", async () => {
    const provider = mock([{ text: "only" }])
    await provider.generate({ messages: [], tools: [] })
    await expect(provider.generate({ messages: [], tools: [] })).rejects.toThrow(/exhausted/)
  })

  it("propagates scripted errors and waits for delays", async () => {
    const started = Date.now()
    const provider = mock([
      { text: "", delay: 15 },
      { text: "", error: "boom" },
    ])
    await provider.generate({ messages: [], tools: [] })
    expect(Date.now() - started).toBeGreaterThanOrEqual(10)
    await expect(provider.generate({ messages: [], tools: [] })).rejects.toThrow("boom")
  })
})
