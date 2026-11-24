import { describe, expect, it, vi } from "vitest"
import { gateway } from "../src/providers/gateway.js"
import { extractJsonObjects, parseAgentReply, PromptProtocolError, renderPrompt } from "../src/providers/prompt.js"

const request = { messages: [{ role: "user" as const, content: "What is the weather?" }], tools: [] }

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  } as unknown as Response
}

describe("prompt protocol JSON parsing", () => {
  it("reads a final answer wrapped in a code fence and prose", () => {
    const reply = parseAgentReply(
      'Sure, here you go:\n```json\n{"action":"final","answer":"It is sunny."}\n```\nThanks!',
    )
    expect(reply).toMatchObject({ action: "final", answer: "It is sunny." })
  })

  it("extracts a tool call from extra text", () => {
    const reply = parseAgentReply(
      'I will check. {"action":"tool","tool":"get_weather","input":{"city":"Alexandria"}} done',
    )
    expect(reply).toMatchObject({ action: "tool", tool: "get_weather", input: { city: "Alexandria" } })
  })

  it("handles nested objects and braces inside strings", () => {
    const text = 'prefix {"action":"final","answer":"JSON looks like {\\"a\\":1} and {nested}"} suffix'
    expect(parseAgentReply(text)).toMatchObject({ action: "final", answer: 'JSON looks like {"a":1} and {nested}' })
  })

  it("accepts tool replies without an explicit action", () => {
    expect(parseAgentReply('{"tool":"ping","input":{}}')).toMatchObject({ action: "tool", tool: "ping" })
  })

  it("rejects malformed JSON with a useful error", () => {
    expect(() => parseAgentReply('{"action":"final","answer": }')).toThrow(PromptProtocolError)
  })

  it("extracts multiple balanced objects", () => {
    expect(extractJsonObjects('a {"x":1} b {"y":{"z":2}} c')).toEqual([{ x: 1 }, { y: { z: 2 } }])
  })
})

describe("gateway provider", () => {
  it("posts the documented shape and reads data.result", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({
        prompt: expect.stringContaining("Conversation"),
        config: { stream: false },
      })
      return response({ result: '{"action":"final","answer":"hello"}' })
    })
    const provider = gateway({ endpoint: "https://gateway.test", fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await provider.generate(request)

    expect(result.text).toBe("hello")
    expect(fetch).toHaveBeenCalledWith("https://gateway.test", expect.objectContaining({ method: "POST" }))
  })

  it("returns native-style tool calls from the JSON protocol", async () => {
    const fetch = vi.fn(async () =>
      response({ result: '{"action":"tool","tool":"get_weather","input":{"city":"Cairo"}}' }),
    )
    const provider = gateway({ endpoint: "https://gateway.test", fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await provider.generate({
      ...request,
      tools: [{ name: "get_weather", description: "weather", inputSchema: { type: "object" } }],
    })

    expect(result.toolCalls).toHaveLength(1)
    expect(result.toolCalls?.[0]).toMatchObject({ name: "get_weather", input: { city: "Cairo" } })
  })

  it("retries with the parse error appended and then succeeds", async () => {
    const replies = ["not json", '```json\n{"action":"final","answer":"fixed"}\n```']
    const prompts: string[] = []
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      prompts.push(JSON.parse(String(init.body)).prompt)
      return response({ result: replies.shift() })
    })
    const provider = gateway({ endpoint: "https://gateway.test", fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await provider.generate(request)

    expect(result.text).toBe("fixed")
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain("previous reply was")
  })

  it("fails after two parse retries", async () => {
    const fetch = vi.fn(async () => response({ result: "still not json" }))
    const provider = gateway({ endpoint: "https://gateway.test", fetch: fetch as unknown as typeof globalThis.fetch })

    await expect(provider.generate(request)).rejects.toThrow(/could not produce protocol JSON/)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("retries transient HTTP failures with backoff", async () => {
    let calls = 0
    const fetch = vi.fn(async () => {
      calls += 1
      return calls === 1 ? response("busy", 500) : response({ result: '{"action":"final","answer":"ok"}' })
    })
    const provider = gateway({
      endpoint: "https://gateway.test",
      fetch: fetch as unknown as typeof globalThis.fetch,
      retries: 1,
    })
    const result = await provider.generate(request)

    expect(result.text).toBe("ok")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("times out a hanging request", async () => {
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
        }),
    )
    const provider = gateway({
      endpoint: "https://gateway.test",
      fetch: fetch as unknown as typeof globalThis.fetch,
      timeoutMs: 10,
      retries: 0,
    })

    await expect(provider.generate(request)).rejects.toThrow(/timed out|aborted/)
  })

  it("fails clearly when no endpoint is configured", () => {
    expect(() => gateway()).toThrow(/requires an endpoint/)
  })

  it("renders system instructions and tool specs into the single prompt", () => {
    const prompt = renderPrompt({
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "hi" },
      ],
      tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object" } }],
    })
    expect(prompt).toContain("Be brief.")
    expect(prompt).toContain("### ping")
    expect(prompt).toContain("USER: hi")
    expect(prompt).toContain('"action":"tool"')
  })
})
