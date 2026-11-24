import { describe, expect, it, vi } from "vitest"
import { custom, openaiCompatible, workersAI } from "../src/providers/index.js"

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

describe("custom provider", () => {
  it("wraps a function and accepts a string or a full response", async () => {
    const provider = custom(async (request) => `echo:${request.messages[0]?.content}`)
    await expect(provider.generate({ messages: [{ role: "user", content: "hi" }], tools: [] })).resolves.toMatchObject({
      text: "echo:hi",
    })
    const full = custom(() => ({ text: "full", usage: { totalTokens: 1 } }))
    await expect(full.generate({ messages: [], tools: [] })).resolves.toMatchObject({
      text: "full",
      usage: { totalTokens: 1 },
    })
  })
})

describe("openaiCompatible provider", () => {
  it("maps messages and tools into the OpenAI chat-completions shape", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({
        model: "test-model",
        messages: [
          { role: "user", content: "hello" },
          {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "c1", type: "function", function: { name: "ping" } }],
          },
          { role: "tool", content: "pong", tool_call_id: "c1" },
        ],
        tools: [{ type: "function", function: { name: "ping", parameters: { type: "object" } } }],
      })
      return response({
        choices: [
          {
            message: { content: "done", tool_calls: [{ id: "c2", function: { name: "calc", arguments: '{"a":1}' } }] },
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      })
    })
    const provider = openaiCompatible({
      baseURL: "https://api.test/v1/",
      apiKey: "secret",
      model: "test-model",
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    const result = await provider.generate({
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "ping", input: { ok: true } }] },
        { role: "tool", content: "pong", toolCallId: "c1" },
      ],
      tools: [{ name: "ping", description: "ping", inputSchema: { type: "object" } }],
    })

    expect(result.text).toBe("done")
    expect(result.toolCalls).toEqual([{ id: "c2", name: "calc", input: { a: 1 } }])
    expect(result.usage).toMatchObject({ inputTokens: 3, outputTokens: 2, totalTokens: 5 })
    expect(fetch).toHaveBeenCalledWith(
      "https://api.test/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    )
  })

  it("rejects a response without choices", async () => {
    const provider = openaiCompatible({
      baseURL: "https://api.test/v1",
      model: "m",
      fetch: (async () => response({})) as unknown as typeof globalThis.fetch,
    })
    await expect(provider.generate({ messages: [], tools: [] })).rejects.toThrow(/no choices/)
  })
})

describe("workersAI provider", () => {
  it("calls the AI binding and parses native tool calls", async () => {
    const run = vi.fn(async (_model: string, body: unknown) => {
      expect(body).toMatchObject({ messages: [{ role: "user", content: "hi" }] })
      return { response: "done", tool_calls: [{ id: "c1", function: { name: "ping", arguments: '{"ok":true}' } }] }
    })
    const provider = workersAI({ binding: { run } })
    const result = await provider.generate({ messages: [{ role: "user", content: "hi" }], tools: [] })
    expect(result.text).toBe("done")
    expect(result.toolCalls?.[0]).toMatchObject({ name: "ping", input: { ok: true } })
  })

  it("accepts the JSON protocol fallback", async () => {
    const provider = workersAI({
      binding: { run: async () => ({ response: '{"action":"tool","tool":"ping","input":{}}' }) },
    })
    const result = await provider.generate({
      messages: [],
      tools: [{ name: "ping", description: "", inputSchema: {} }],
    })
    expect(result.toolCalls?.[0]?.name).toBe("ping")
  })
})
