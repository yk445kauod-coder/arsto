import { describe, expect, it } from "vitest"
import { z } from "zod"
import { executeTool, inputJsonSchema, renderToolSpecs, toToolSpec, tool, validateInput } from "../src/tool.js"

describe("tool()", () => {
  it("creates a tool and renders its shorthand input as JSON Schema", () => {
    const getWeather = tool({
      name: "get_weather",
      description: "Get weather for a city",
      input: { city: "string" },
      run: async ({ city }) => ({ temp: 29, city }),
    })

    expect(getWeather.name).toBe("get_weather")
    expect(inputJsonSchema(getWeather)).toEqual({
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    })
    expect(renderToolSpecs([getWeather])).toContain("### get_weather")
    expect(toToolSpec(getWeather).inputSchema).toMatchObject({ properties: { city: { type: "string" } } })
  })

  it("validates shorthand values", async () => {
    const shape = { city: "string" as const, days: "number" as const, metric: "boolean" as const }
    await expect(validateInput(shape, { city: "Alexandria", days: 3, metric: true })).resolves.toMatchObject({
      ok: true,
    })
    const bad = await validateInput(shape, { city: 5, days: Number.NaN, metric: "yes" })
    expect(bad.ok).toBe(false)
    expect(bad.errors?.join(" ")).toMatch(/city/)
  })

  it("supports Zod schemas", async () => {
    const schema = z.object({ city: z.string(), days: z.number().int().positive() })
    await expect(validateInput(schema, { city: "Cairo", days: 2 })).resolves.toMatchObject({ ok: true })
    const bad = await validateInput(schema, { city: "Cairo", days: -1 })
    expect(bad.ok).toBe(false)
    expect(bad.errors?.join(" ")).toMatch(/days/)
    expect(inputJsonSchema(tool({ name: "x", description: "x", input: schema, run: () => 1 }))).toMatchObject({
      type: "object",
      // zod v4 reports .int() as JSON Schema "integer", which is the accurate mapping.
      properties: { city: { type: "string" }, days: { type: "integer" } },
    })
  })

  it("captures tool errors as observations", async () => {
    const broken = tool({
      name: "broken",
      description: "Always fails",
      input: { value: "number" },
      run: () => {
        throw new Error("kaboom")
      },
    })
    const result = await executeTool(broken, { value: 1 })
    expect(result.ok).toBe(false)
    expect(result.observation).toBe("Error: kaboom")
  })

  it("validates declared tool output", async () => {
    const toolWithOutput = tool({
      name: "typed",
      description: "Returns a typed value",
      input: {},
      output: z.object({ ok: z.boolean() }),
      run: () => ({ ok: "nope" }) as never,
    })
    const result = await executeTool(toolWithOutput, {})
    expect(result.ok).toBe(false)
    expect(result.observation).toContain("Invalid output")
  })

  it("returns observations for invalid input without running", async () => {
    let ran = false
    const strict = tool({
      name: "strict",
      description: "Needs a number",
      input: { value: "number" },
      run: () => {
        ran = true
        return "ok"
      },
    })
    const result = await executeTool(strict, { value: "nope" })
    expect(ran).toBe(false)
    expect(result.observation).toContain("Invalid input")
  })
})
