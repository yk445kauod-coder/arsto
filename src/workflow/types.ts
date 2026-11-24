import type { MaybePromise } from "../types.js"

export interface WorkflowContext {
  input: string
  outputs: Record<string, unknown>
  context: Record<string, unknown>
  signal?: AbortSignal
  runId: string
}

export type WorkflowNodeRun = (input: unknown, context: WorkflowContext) => MaybePromise<unknown>

export interface WorkflowNode {
  id: string
  name?: string
  run: WorkflowNodeRun
  retries?: number
  timeoutMs?: number
}

export interface WorkflowEdge {
  from: string
  to: string
  /** Only follow the edge when this returns true. */
  when?: (output: unknown, context: WorkflowContext) => boolean
}

export interface WorkflowOptions {
  name?: string
  description?: string
  nodes: readonly WorkflowNode[]
  edges: readonly WorkflowEdge[]
}

export interface WorkflowRunOptions {
  context?: Record<string, unknown>
  signal?: AbortSignal
}

export type WorkflowStatus = "done" | "error" | "timeout" | "aborted"

export interface WorkflowResult {
  output: unknown
  outputs: Record<string, unknown>
  status: WorkflowStatus
  steps: number
  error?: string
  context: Record<string, unknown>
}
