import { tool, type ToolDefinition } from "../tool.js"

export interface ShellToolOptions {
  cwd: string
  timeoutMs?: number
  maxBytes?: number
}

/** Node-only shell tool. Gate it with a permission rule and an approval hook. */
export function shellTool(options: ShellToolOptions): ToolDefinition<{ command: string; cwd?: string }> {
  return tool({
    name: "shell",
    description: "Run a shell command in the workspace. Dangerous: require approval in production.",
    input: { command: "string", cwd: "any" },
    permissions: { action: "shell", resource: (input: { cwd?: string }) => input.cwd ?? "" },
    async run(input) {
      const { exec } = await import("node:child_process")
      const nodePath = await import("node:path")
      const base = nodePath.resolve(options.cwd)
      const cwd = nodePath.resolve(base, input.cwd ?? "")
      if (cwd !== base && !cwd.startsWith(`${base}${nodePath.sep}`))
        throw new Error(`cwd escapes the workspace: ${input.cwd}`)
      return new Promise((resolve, reject) => {
        exec(
          input.command,
          {
            cwd,
            timeout: options.timeoutMs ?? 60_000,
            maxBuffer: options.maxBytes ?? 1_000_000,
            env: { ...process.env },
          },
          (error, stdout, stderr) => {
            const result = {
              command: input.command,
              stdout: truncate(stdout, options.maxBytes ?? 1_000_000),
              stderr: truncate(stderr, options.maxBytes ?? 1_000_000),
              code: typeof error?.code === "number" ? error.code : error ? 1 : 0,
            }
            if (error && typeof error.code === "string") reject(new Error(error.message))
            else resolve(result)
          },
        )
      })
    },
  })
}

function truncate(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max)}\n...[truncated]` : value
}
