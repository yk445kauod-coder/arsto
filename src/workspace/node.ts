import type { Workspace, WorkspaceEntry, WorkspaceWriteResult } from "./types.js"

/** Node workspace backed by the real filesystem, sandboxed to `root`. */
export function nodeWorkspace(root: string): Workspace {
  const resolve = async (path: string) => {
    const fs = await import("node:fs/promises")
    const nodePath = await import("node:path")
    const base = nodePath.resolve(root)
    const target = nodePath.resolve(base, path)
    if (target !== base && !target.startsWith(`${base}${nodePath.sep}`))
      throw new Error(`path escapes the workspace: ${path}`)
    return { fs, nodePath, base, target }
  }

  return {
    async read(path) {
      const { fs, target } = await resolve(path)
      return fs.readFile(target, "utf8")
    },
    async write(path, content): Promise<WorkspaceWriteResult> {
      const { fs, nodePath, target } = await resolve(path)
      await fs.mkdir(nodePath.dirname(target), { recursive: true })
      await fs.writeFile(target, content, "utf8")
      return { path, bytes: new TextEncoder().encode(content).length }
    },
    async edit(path, oldText, newText, replaceAll = false): Promise<WorkspaceWriteResult> {
      if (!oldText) throw new Error("oldText must not be empty")
      const current = await this.read(path)
      if (!current.includes(oldText)) throw new Error(`oldText was not found in ${path}`)
      const next = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText)
      return this.write(path, next)
    },
    async list(path = ""): Promise<WorkspaceEntry[]> {
      const { fs, nodePath, base, target } = await resolve(path)
      const entries: WorkspaceEntry[] = []
      const walk = async (directory: string) => {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          const absolute = nodePath.join(directory, entry.name)
          const relative = nodePath.relative(base, absolute).replaceAll(nodePath.sep, "/")
          if (entry.isDirectory()) {
            entries.push({ path: relative, size: 0, directory: true })
            await walk(absolute)
          } else if (entry.isFile()) {
            const stat = await fs.stat(absolute)
            entries.push({ path: relative, size: stat.size, directory: false })
          }
        }
      }
      await walk(target)
      return entries.sort((a, b) => a.path.localeCompare(b.path))
    },
    async remove(path) {
      const { fs, target } = await resolve(path)
      await fs.rm(target, { recursive: true, force: true })
    },
    async exists(path) {
      const { fs, target } = await resolve(path)
      try {
        await fs.access(target)
        return true
      } catch {
        return false
      }
    },
  }
}
