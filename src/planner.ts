import { parseJsonText } from "./structured.js"
import type { Message, Provider } from "./types.js"

export interface PlannerOptions {
  model?: Provider
  maxReplans?: number
  instructions?: string
}

export interface Plan {
  steps: string[]
  raw?: unknown
}

export async function createPlan(options: {
  model: Provider
  input: string
  context?: Record<string, unknown>
  instructions?: string
  signal?: AbortSignal
}): Promise<Plan | undefined> {
  const response = await options.model.generate({
    messages: [
      {
        role: "system",
        content:
          options.instructions ??
          'You are a planner. Break the task into short, ordered steps. Reply ONLY with JSON: {"steps":["step 1","step 2"]}. Use at most 8 steps.',
      },
      {
        role: "user",
        content: [options.input, options.context ? `Context: ${JSON.stringify(options.context)}` : ""]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    tools: [],
    config: { temperature: 0.2, maxTokens: 400 },
    signal: options.signal,
  })
  return parsePlan(response.text)
}

export async function replan(options: {
  model: Provider
  input: string
  plan: readonly string[]
  error: string
  context?: Record<string, unknown>
  signal?: AbortSignal
}): Promise<Plan | undefined> {
  const response = await options.model.generate({
    messages: [
      {
        role: "system",
        content:
          'You are a planner. The current plan hit an error. Produce a repaired plan. Reply ONLY with JSON: {"steps":["step 1","step 2"]}.',
      },
      {
        role: "user",
        content: [
          `Task: ${options.input}`,
          `Current plan:\n${options.plan.map((step, index) => `${index + 1}. ${step}`).join("\n")}`,
          `Error:\n${options.error}`,
          options.context ? `Context: ${JSON.stringify(options.context)}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    tools: [],
    config: { temperature: 0.2, maxTokens: 400 },
    signal: options.signal,
  })
  return parsePlan(response.text)
}

export function parsePlan(text: string): Plan | undefined {
  try {
    const value = parseJsonText(text)
    if (Array.isArray(value)) return { steps: value.map(String), raw: value }
    if (value && typeof value === "object" && Array.isArray((value as { steps?: unknown }).steps))
      return {
        steps: ((value as { steps: unknown[] }).steps ?? []).map((step) =>
          typeof step === "string"
            ? step
            : typeof step === "object" && step
              ? String((step as { title?: unknown }).title ?? JSON.stringify(step))
              : String(step),
        ),
        raw: value,
      }
  } catch {
    // A planner failure is non-fatal; the agent can still run without a plan.
  }
  return undefined
}

export function planMessage(plan: Plan): Message {
  return {
    role: "system",
    content: `Plan:\n${plan.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`,
  }
}
