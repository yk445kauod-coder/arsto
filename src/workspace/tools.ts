import { tool, type ToolDefinition } from "../tool.js"
import type { Workspace } from "./types.js"

export interface WorkspaceToolsOptions {
  /** Maximum lines returned by search_files. Default: 100. */
  maxSearchResults?: number
  /** Maximum bytes returned by read_file. Default: 200000. */
  maxReadBytes?: number
}

export function workspaceTools(workspace: Workspace, options: WorkspaceToolsOptions = {}): ToolDefinition[] {
  const maxSearchResults = options.maxSearchResults ?? 100
  const maxReadBytes = options.maxReadBytes ?? 200_000

  return [
    tool({
      name: "read_file",
      description: "Read a text file from the workspace.",
      input: { path: "string" },
      permissions: { action: "read", resource: ({ path }: { path: string }) => path },
      async run({ path }: { path: string }) {
        const content = await workspace.read(path)
        return content.length > maxReadBytes ? `${content.slice(0, maxReadBytes)}\n...[truncated]` : content
      },
    }),
    tool({
      name: "write_file",
      description: "Create or overwrite a text file in the workspace.",
      input: { path: "string", content: "string" },
      permissions: { action: "write", resource: ({ path }: { path: string }) => path },
      async run({ path, content }: { path: string; content: string }) {
        return workspace.write(path, content)
      },
    }),
    tool({
      name: "edit_file",
      description: "Replace an exact text block in a workspace file. Use replaceAll to replace every occurrence.",
      input: { path: "string", oldText: "string", newText: "string", replaceAll: "any" },
      permissions: { action: "write", resource: ({ path }: { path: string }) => path },
      async run(input: { path: string; oldText: string; newText: string; replaceAll?: boolean }) {
        return workspace.edit(input.path, input.oldText, input.newText, input.replaceAll === true)
      },
    }),
    tool({
      name: "list_files",
      description: "List files in the workspace, optionally under a directory.",
      input: { path: "any" },
      permissions: { action: "read", resource: (input: { path?: string }) => input.path ?? "" },
      async run({ path }: { path?: string }) {
        return workspace.list(path ?? "")
      },
    }),
    tool({
      name: "delete_file",
      description: "Delete a file or directory from the workspace.",
      input: { path: "string" },
      permissions: { action: "write", resource: ({ path }: { path: string }) => path },
      async run({ path }: { path: string }) {
        await workspace.remove(path)
        return { deleted: path }
      },
    }),
    tool({
      name: "search_files",
      description: "Search workspace file contents for a literal query. Returns file, line number and line text.",
      input: { query: "string", path: "any" },
      permissions: { action: "read", resource: (input: { path?: string }) => input.path ?? "" },
      async run({ query, path }: { query: string; path?: string }) {
        const matches: { path: string; line: number; text: string }[] = []
        for (const entry of await workspace.list(path ?? "")) {
          if (entry.directory) continue
          const content = await workspace.read(entry.path)
          const lines = content.split(/\r?\n/)
          for (let index = 0; index < lines.length; index++) {
            if (lines[index]!.toLowerCase().includes(query.toLowerCase())) {
              matches.push({ path: entry.path, line: index + 1, text: lines[index]!.slice(0, 500) })
              if (matches.length >= maxSearchResults) return { matches, truncated: true }
            }
          }
        }
        return { matches, truncated: false }
      },
    }),
  ]
}
