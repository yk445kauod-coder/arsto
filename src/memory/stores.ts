import type { Message } from "../types.js"
import type { Store } from "./types.js"

/** Process-local store. Useful for tests and single-process servers. */
export function inMemory(initial: Record<string, Message[]> = {}): Store {
  const data = new Map(Object.entries(initial).map(([key, messages]) => [key, [...messages]]))
  return {
    load: (key) => [...(data.get(key) ?? [])],
    save: (key, messages) => {
      data.set(key, [...messages])
    },
    delete: (key) => {
      data.delete(key)
    },
  }
}

export interface JsonFileOptions {
  directory: string
  pretty?: boolean
}

/** Node-only JSON file store. Imported lazily so browser bundles stay clean. */
export function jsonFile(directoryOrOptions: string | JsonFileOptions): Store {
  const options = typeof directoryOrOptions === "string" ? { directory: directoryOrOptions } : directoryOrOptions
  const pretty = options.pretty ?? true
  let base: string | undefined

  const resolve = async (key: string) => {
    const fs = await import("node:fs/promises")
    const path = await import("node:path")
    base ??= path.resolve(options.directory)
    await fs.mkdir(base, { recursive: true })
    return path.join(base, `${safeKey(key)}.json`)
  }

  return {
    async load(key) {
      const fs = await import("node:fs/promises")
      const file = await resolve(key)
      try {
        const text = await fs.readFile(file, "utf8")
        const parsed = JSON.parse(text)
        return Array.isArray(parsed) ? (parsed as Message[]) : []
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
        throw error
      }
    },
    async save(key, messages) {
      const fs = await import("node:fs/promises")
      const file = await resolve(key)
      await fs.writeFile(file, JSON.stringify(messages, null, pretty ? 2 : undefined), "utf8")
    },
    async delete(key) {
      const fs = await import("node:fs/promises")
      const file = await resolve(key)
      await fs.rm(file, { force: true })
    },
  }
}

/** Browser store backed by localStorage. */
export function localStorage(prefix = "arsto"): Store {
  return {
    load(key) {
      const storage = globalThis.localStorage
      if (!storage) throw new Error("localStorage is not available in this environment")
      const text = storage.getItem(storageKey(prefix, key))
      if (!text) return []
      try {
        const parsed = JSON.parse(text)
        return Array.isArray(parsed) ? (parsed as Message[]) : []
      } catch {
        return []
      }
    },
    save(key, messages) {
      const storage = globalThis.localStorage
      if (!storage) throw new Error("localStorage is not available in this environment")
      storage.setItem(storageKey(prefix, key), JSON.stringify(messages))
    },
    delete(key) {
      globalThis.localStorage?.removeItem(storageKey(prefix, key))
    },
  }
}

function storageKey(prefix: string, key: string) {
  return `${prefix}:${key}`
}

function safeKey(key: string) {
  return key.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "default"
}
