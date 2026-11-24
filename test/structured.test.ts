import { describe, expect, it } from "vitest"
import { z } from "zod"
import { Agent, parseJsonText, StructuredOutputError, structuredInstructions } from "../src/index.js"
import { mock } from "../src/providers/index.js"

const person = z.object({ name: z.string(), age: z.number().int() })

describe("structured output", () => {
  it("parses a fenced JSON answer and validates it", async () => {
    const provider = mock([{ text: 'Here it is:\n```json\n{"name":"Ada","age":36}\n```' }])
    const agent = new Agent({ model: provider })
    const result = await agent.run("extract", { schema: person })

    expect(result.status).toBe("done")
    expect(result.output).toEqual({ name: "Ada", age: 36 })
  })

  it("retries with a correction after schema validation fails", async () => {
    const provider = mock([{ text: '{"name":"Ada","age":"old"}' }, { text: '{"name":"Ada","age":36}' }])
    const agent = new Agent({ model: provider })
    const result = await agent.run("extract", { schema: person })

    expect(result.status).toBe("done")
    expect(result.output).toEqual({ name: "Ada", age: 36 })
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.messages.at(-1)?.content).toContain("not valid structured output")
  })

  it("fails after the configured number of structured retries", async () => {
    const provider = mock([{ text: '{"name":"Ada","age":"old"}' }], { repeatLast: true })
    const agent = new Agent({ model: provider })
    const result = await agent.run("extract", { schema: person, structuredRetries: 1 })

    expect(result.status).toBe("error")
    expect(result.error).toMatch(/structured output invalid/)
    expect(provider.calls).toHaveLength(2)
  })

  it("supports array roots", async () => {
    const provider = mock([{ text: '[{"name":"Ada","age":36},{"name":"Grace","age":85}]' }])
    const agent = new Agent({ model: provider })
    const result = await agent.run("extract", { schema: z.array(person) })

    expect(result.output).toHaveLength(2)
  })

  it("parses JSON with surrounding prose", () => {
    expect(parseJsonText('answer: {"ok":true} thanks')).toEqual({ ok: true })
    expect(parseJsonText("```json\n[1,2,3]\n```")).toEqual([1, 2, 3])
    expect(() => parseJsonText("no json here")).toThrow(StructuredOutputError)
  })

  it("renders the schema into the system instructions", () => {
    const text = structuredInstructions(person)
    expect(text).toContain("ONE JSON value")
    expect(text).toContain('"name"')
    expect(text).toContain('"age"')
  })
})
