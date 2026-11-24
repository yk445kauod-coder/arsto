import { isSchemaLike, schemaToJsonSchema, validateOutput, type SchemaLike } from "./tool.js"

export type StructuredSchema<T = unknown> = SchemaLike<T>

export class StructuredOutputError extends Error {
  constructor(
    message: string,
    readonly raw: string,
    readonly issues: readonly string[] = [],
  ) {
    super(message)
    this.name = "StructuredOutputError"
  }
}

/** Extracts and parses the first JSON value in a model reply. */
export function parseJsonText(text: string): unknown {
  const trimmed = text.trim()
  if (!trimmed) throw new StructuredOutputError("model returned an empty structured response", text)
  const candidates = jsonCandidates(trimmed)
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // Keep looking.
    }
  }
  const extracted = extractJsonValue(trimmed)
  if (extracted !== undefined) return extracted
  throw new StructuredOutputError("model reply did not contain valid JSON", text)
}

export async function validateStructured<T>(
  schema: StructuredSchema<T>,
  text: string,
): Promise<{ ok: true; value: T } | { ok: false; issues: string[] }> {
  let value: unknown
  try {
    value = parseJsonText(text)
  } catch (error) {
    return { ok: false, issues: [error instanceof Error ? error.message : String(error)] }
  }
  const result = await validateOutput(schema, value)
  if (result.ok) return { ok: true, value: result.value as T }
  return { ok: false, issues: result.errors ?? ["value did not match the schema"] }
}

export function structuredInstructions(schema: StructuredSchema): string {
  return [
    "Return your final answer as ONE JSON value and nothing else.",
    "Do not use markdown or code fences.",
    `Required JSON schema: ${JSON.stringify(schemaToJsonSchema(schema))}`,
  ].join("\n")
}

export function correctionMessage(issues: readonly string[]): string {
  return [
    "Your previous reply was not valid structured output.",
    ...issues.slice(0, 8).map((issue) => `- ${issue}`),
    "Reply again with only a JSON value that matches the required schema.",
  ].join("\n")
}

export function isStructuredSchema(value: unknown): value is StructuredSchema {
  return isSchemaLike(value)
}

function jsonCandidates(text: string): string[] {
  const candidates: string[] = []
  const fences = text.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)
  for (const match of fences) if (match[1]) candidates.push(match[1].trim())
  candidates.push(text)
  const firstObject = text.indexOf("{")
  const firstArray = text.indexOf("[")
  const first = [firstObject, firstArray].filter((index) => index >= 0).sort((a, b) => a - b)[0]
  if (first !== undefined && first > 0) candidates.push(text.slice(first))
  return [...new Set(candidates.filter(Boolean))]
}

function extractJsonValue(text: string): unknown {
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((index) => index >= 0).sort((a, b) => a - b)
  for (const start of starts) {
    const end = balancedEnd(text, start)
    if (end < 0) continue
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      // Try the next start.
    }
  }
  return undefined
}

function balancedEnd(text: string, start: number): number {
  const open = text[start]
  const close = open === "{" ? "}" : "]"
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}
