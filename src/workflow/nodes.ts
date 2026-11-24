import type { Agent } from "../agent.js"
import { executeTool, type ToolDefinition } from "../tool.js"
import type { WorkflowNode, WorkflowNodeRun } from "./types.js"

export function node(
  id: string,
  run: WorkflowNodeRun,
  options: { name?: string; retries?: number; timeoutMs?: number } = {},
): WorkflowNode {
  return { id, name: options.name, run, retries: options.retries, timeoutMs: options.timeoutMs }
}

export function transform(id: string, fn: (input: unknown) => unknown, options?: { name?: string }): WorkflowNode {
  return node(id, (input) => fn(input), options)
}

export function agentNode(
  id: string,
  agent: Agent,
  options: { prompt?: (input: unknown) => string; name?: string } = {},
): WorkflowNode {
  return node(
    id,
    async (input, context) => {
      const prompt = options.prompt ? options.prompt(input) : typeof input === "string" ? input : JSON.stringify(input)
      const result = await agent.run(prompt, { context: context.context, signal: context.signal })
      return result.output
    },
    { name: options.name ?? agent.name },
  )
}

export function toolNode(
  id: string,
  tool: ToolDefinition,
  options: { input?: (input: unknown) => unknown; name?: string } = {},
): WorkflowNode {
  return node(
    id,
    async (input, context) => {
      const result = await executeTool(tool, options.input ? options.input(input) : input, {
        signal: context.signal,
        context: context.context,
      })
      if (!result.ok) throw new Error(result.observation)
      return result.output
    },
    { name: options.name ?? tool.name },
  )
}

export function condition(id: string, fn: (input: unknown) => boolean, options?: { name?: string }): WorkflowNode {
  return node(id, (input) => ({ value: input, result: fn(input) }), options)
}

export function merge(
  id: string,
  fn: (inputs: Record<string, unknown>) => unknown = (inputs) => inputs,
  options?: { name?: string },
): WorkflowNode {
  return node(id, (input) => fn((input ?? {}) as Record<string, unknown>), options)
}

export function wait(id: string, ms: number, options?: { name?: string }): WorkflowNode {
  return node(
    id,
    async (input, context) => {
      await new Promise<void>((resolve, reject) => {
        if (context.signal?.aborted) return reject(new Error("workflow aborted"))
        const timer = setTimeout(resolve, ms)
        context.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer)
            reject(new Error("workflow aborted"))
          },
          { once: true },
        )
      })
      return input
    },
    options,
  )
}

export function approval(
  id: string,
  approve: (input: unknown) => boolean | Promise<boolean>,
  options?: { name?: string },
): WorkflowNode {
  return node(
    id,
    async (input) => {
      if (!(await approve(input))) throw new Error("workflow node was not approved")
      return input
    },
    options,
  )
}
