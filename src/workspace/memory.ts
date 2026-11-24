import type { Workspace, WorkspaceEntry, WorkspaceWriteResult } from "./types.js"

/** In-memory workspace. Runs in browsers, Workers and tests. */
export class MemoryWorkspace implements Workspace {
  private readonly files = new Map<string, string>()

  constructor(initial: Record<string, string> = {}) {
    for (const [path, content] of Object.entries(initial)) this.files.set(clean(path), content)
  }

  async read(path: string): Promise<string> {
    const key = clean(path)
    const value = this.files.get(key)
    if (value === undefined) throw new Error(`file not found: ${key}`)
    return value
  }

  async write(path: string, content: string): Promise<WorkspaceWriteResult> {
    if (typeof content !== "string") throw new Error("content must be a string")
    const key = clean(path)
    this.files.set(key, content)
    return { path: key, bytes: new TextEncoder().encode(content).length }
  }

  async edit(path: string, oldText: string, newText: string, replaceAll = false): Promise<WorkspaceWriteResult> {
    const key = clean(path)
    const current = await this.read(key)
    if (!oldText) throw new Error("oldText must not be empty")
    if (!current.includes(oldText)) throw new Error(`oldText was not found in ${key}`)
    const next = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText)
    return this.write(key, next)
  }

  async list(path = ""): Promise<WorkspaceEntry[]> {
    const prefix = clean(path)
    const prefixWithSlash = prefix ? `${prefix}/` : ""
    return [...this.files.entries()]
      .filter(([key]) => !prefix || key === prefix || key.startsWith(prefixWithSlash))
      .map(([key, value]) => ({ path: key, size: new TextEncoder().encode(value).length, directory: false }))
      .sort((a, b) => a.path.localeCompare(b.path))
  }

  async remove(path: string): Promise<void> {
    this.files.delete(clean(path))
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(clean(path))
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.files)
  }
}

export function clean(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+/g, "/")
  if (!normalized || normalized === ".") return ""
  const parts = normalized.split("/")
  if (parts.some((part) => part === "..")) throw new Error(`path escapes the workspace: ${path}`)
  return parts.filter((part) => part && part !== ".").join("/")
}
