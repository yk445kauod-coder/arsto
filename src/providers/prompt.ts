import type { Message, ToolCall, ToolSpec } from "../types.js"
import { makeId } from "../types.js"

export interface ParsedReply {
  action: "tool" | "final"
  answer?: string
  tool?: string
  input?: unknown
  raw: string
}

export class PromptProtocolError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message)
    this.name = "PromptProtocolError"
  }
}

const PROTOCOL = `You are an AI agent running inside a tool loop.

To call a tool, reply with ONLY this JSON object:
{"action":"tool","tool":"<tool name>","input":{<arguments>}}

To finish, reply with ONLY this JSON object:
{"action":"final","answer":"<your answer>"}

Rules:
- No markdown, no code fences, no commentary outside the JSON object.
- Call at most one tool per reply.
- Use only the tools listed below.
- Never invent tool results. Wait for the observation, then continue.
- When you have enough information, use action "final".`

export function renderPrompt(request: { messages: readonly Message[]; tools: readonly ToolSpec[] }): string {
  const system = request.messages.filter((message) => message.role === "system").map((message) => message.content)
  const conversation = request.messages
    .filter((message) => message.role !== "system")
    .map(formatMessage)
    .join("\n\n")
  const tools = request.tools.length
    ? request.tools
        .map((tool) => `### ${tool.name}\n${tool.description}\nInput JSON schema: ${JSON.stringify(tool.inputSchema)}`)
        .join("\n\n")
    : "No tools are available."

  return [
    PROTOCOL,
    system.length ? `## Instructions\n${system.join("\n\n")}` : "",
    `## Tools\n${tools}`,
    `## Conversation\n${conversation}`,
    `## Your reply`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

export function parseAgentReply(text: string): ParsedReply {
  const raw = text.trim()
  if (!raw) throw new PromptProtocolError("model returned an empty reply", text)

  for (const candidate of candidates(raw)) {
    for (const object of extractJsonObjects(candidate)) {
      const parsed = toParsed(object, raw)
      if (parsed) return parsed
    }
    // The whole candidate may itself be a JSON object with leading/trailing prose.
    try {
      const value = JSON.parse(candidate)
      const parsed = toParsed(value, raw)
      if (parsed) return parsed
    } catch {
      // Try the next candidate.
    }
  }

  throw new PromptProtocolError(
    `model reply was not valid protocol JSON. Reply with only {"action":"tool",...} or {"action":"final",...}`,
    text,
  )
}

function candidates(text: string): string[] {
  const result: string[] = []
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/g
  for (const match of text.matchAll(fence)) if (match[1]) result.push(match[1].trim())
  result.push(text)
  const first = text.indexOf("{")
  if (first > 0) result.push(text.slice(first))
  return [...new Set(result.filter(Boolean))]
}

/** Extracts balanced top-level JSON objects, ignoring braces inside strings. */
export function extractJsonObjects(text: string): unknown[] {
  const objects: unknown[] = []
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === "{") {
      if (depth === 0) start = index
      depth += 1
      continue
    }
    if (char === "}" && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        const slice = text.slice(start, index + 1)
        try {
          objects.push(JSON.parse(slice))
        } catch {
          // Not valid JSON; keep scanning for the next object.
        }
        start = -1
      }
    }
  }
  return objects
}

function toParsed(value: unknown, raw: string): ParsedReply | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const action = typeof record.action === "string" ? record.action.toLowerCase() : undefined

  if (action === "final" || (action === undefined && "answer" in record)) {
    const answer = record.answer ?? record.final ?? record.output ?? record.text
    if (typeof answer === "string") return { action: "final", answer, raw }
    return { action: "final", answer: answer === undefined ? "" : JSON.stringify(answer), raw }
  }

  const tool = record.tool ?? record.name ?? record.tool_name
  if (
    action === "tool" ||
    (action === undefined && typeof tool === "string" && ("input" in record || "arguments" in record))
  ) {
    if (typeof tool !== "string" || !tool.trim()) return undefined
    return {
      action: "tool",
      tool,
      input: record.input ?? record.arguments ?? {},
      raw,
    }
  }
  return undefined
}

export function finalReply(answer: string): string {
  return JSON.stringify({ action: "final", answer })
}

export function toolCallsFor(reply: ParsedReply): ToolCall[] {
  if (reply.action !== "tool" || !reply.tool) return []
  return [{ id: makeId("call"), name: reply.tool, input: reply.input ?? {} }]
}

export function formatMessage(message: Message): string {
  if (message.role === "assistant") {
    const calls = message.toolCalls?.length
      ? `\nTool calls: ${JSON.stringify(message.toolCalls.map((call) => ({ tool: call.name, input: call.input })))}`
      : ""
    return `ASSISTANT: ${message.content}${calls}`
  }
  if (message.role === "tool") return `TOOL OBSERVATION${message.name ? ` (${message.name})` : ""}:\n${message.content}`
  return `USER: ${message.content}`
}
