import type { MaybePromise, Message } from "./types.js"

export interface ApprovalContext {
  tool: string
  input: unknown
  agent?: unknown
}

export type ApprovalHook = (context: ApprovalContext) => MaybePromise<boolean | undefined>
export type Validator<T = unknown> = (value: T) => MaybePromise<boolean | void | string>

export interface GuardOptions {
  /** Maximum model turns. Default: 10. */
  maxSteps?: number
  /** Wall-clock budget for the whole run. Default: 120000 ms. */
  timeoutMs?: number
  /** Maximum tool executions. Default: 20. */
  maxToolCalls?: number
  /** Stop when the estimated total token count crosses this line. */
  maxCostTokens?: number
  /** Human-in-the-loop gate. A string approves that tool name; a function decides per call. */
  requireApproval?: ApprovalHook | string | readonly (ApprovalHook | string)[]
  inputValidator?: Validator<Message[]>
  outputValidator?: Validator<string>
}

export const DEFAULT_MAX_STEPS = 10
export const DEFAULT_TIMEOUT_MS = 120_000
export const DEFAULT_MAX_TOOL_CALLS = 20

export function requireApproval(toolName: string): ApprovalHook
export function requireApproval(rule: ApprovalHook): ApprovalHook
export function requireApproval(rule: string | ApprovalHook): ApprovalHook {
  if (typeof rule === "function") return rule
  return ({ tool }) => (tool === rule ? true : undefined)
}

export function resolveApproval(rule: GuardOptions["requireApproval"]): ApprovalHook | undefined {
  if (!rule) return undefined
  if (typeof rule === "string") return requireApproval(rule)
  if (typeof rule === "function") return rule
  const rules = [...rule]
  if (rules.length === 1) return typeof rules[0] === "string" ? requireApproval(rules[0]) : rules[0]
  return async (context) => {
    for (const item of rules) {
      const hook = typeof item === "string" ? requireApproval(item) : item
      const result = await hook(context)
      if (result === false) return false
      if (result === true) return true
    }
    return undefined
  }
}

export async function validateWith<T>(validator: Validator<T> | undefined, value: T): Promise<string | undefined> {
  if (!validator) return undefined
  const result = await validator(value)
  if (result === false) return "validation failed"
  if (typeof result === "string" && result) return result
  return undefined
}

export function estimateTokens(text: string): number {
  // A deliberately conservative heuristic: ~4 characters per token.
  return Math.ceil(text.length / 4)
}

export function assertPositive(value: number, name: string) {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`)
}
