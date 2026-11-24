import { tool, type ToolDefinition } from "../tool.js"
import type { JSONSchema } from "../types.js"

export interface FileToolOptions {
  baseDir?: string
  maxBytes?: number
}

function inside(root: string, target: string) {
  return (
    target === root ||
    target.startsWith(root.endsWith("/") || root.endsWith("\\") ? root : `${root}/`) ||
    target.startsWith(`${root}\\`)
  )
}

export function readFile(options: FileToolOptions = {}): ToolDefinition<{ path: string; maxBytes?: number }> {
  return tool({
    name: "read_file",
    description: "Read a UTF-8 text file inside the sandbox directory.",
    input: { path: "string", maxBytes: "any" },
    async run(input) {
      const fs = await import("node:fs/promises")
      const path = await import("node:path")
      const root = path.resolve(options.baseDir ?? process.cwd())
      const target = path.resolve(root, input.path)
      if (!inside(root, target)) throw new Error(`path escapes the sandbox: ${input.path}`)
      const stat = await fs.stat(target)
      if (!stat.isFile()) throw new Error(`not a file: ${input.path}`)
      const max = input.maxBytes ?? options.maxBytes ?? 1_000_000
      if (stat.size > max) throw new Error(`file is larger than ${max} bytes`)
      const text = await fs.readFile(target, "utf8")
      return { path: path.relative(root, target), content: text, bytes: new TextEncoder().encode(text).length }
    },
  })
}

export function writeFile(options: FileToolOptions = {}): ToolDefinition<{ path: string; content: string }> {
  return tool({
    name: "write_file",
    description: "Create or overwrite a UTF-8 text file inside the sandbox directory.",
    input: { path: "string", content: "string" },
    async run(input) {
      const fs = await import("node:fs/promises")
      const path = await import("node:path")
      const root = path.resolve(options.baseDir ?? process.cwd())
      const target = path.resolve(root, input.path)
      if (!inside(root, target)) throw new Error(`path escapes the sandbox: ${input.path}`)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, input.content, "utf8")
      return { path: path.relative(root, target), bytes: new TextEncoder().encode(input.content).length }
    },
  })
}

export type { JSONSchema }
