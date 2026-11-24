export interface WranglerOptions {
  name?: string
  main?: string
  compatibilityDate?: string
  ai?: boolean
  durableObjects?: boolean
  vars?: Record<string, string>
  accounts?: boolean
}

/** Generate a Wrangler configuration for an Arsto Worker. */
export function wranglerConfig(options: WranglerOptions = {}) {
  return {
    name: options.name ?? "arsto-agent",
    main: options.main ?? "dist/cloudflare/worker.js",
    compatibility_date: options.compatibilityDate ?? "2025-09-01",
    workers_dev: true,
    ...(options.ai === false ? {} : { ai: { binding: "AI" } }),
    ...(options.durableObjects === false
      ? {}
      : {
          durable_objects: { bindings: [{ name: "AGENT_SESSIONS", class_name: "AgentSession" }] },
          migrations: [{ tag: "v1", new_sqlite_classes: ["AgentSession"] }],
        }),
    ...(options.vars ? { vars: options.vars } : {}),
  }
}

export function wranglerToml(options: WranglerOptions = {}): string {
  const config = wranglerConfig(options)
  const lines: string[] = [
    `name = ${quote(config.name)}`,
    `main = ${quote(config.main)}`,
    `compatibility_date = ${quote(config.compatibility_date)}`,
    "workers_dev = true",
    "",
  ]
  if (config.ai) lines.push("[ai]", `binding = ${quote(config.ai.binding)}`, "")
  if (config.durable_objects) {
    lines.push(
      "[durable_objects]",
      "bindings = [",
      `  { name = "AGENT_SESSIONS", class_name = "AgentSession" }`,
      "]",
      "",
    )
    lines.push("[[migrations]]", 'tag = "v1"', 'new_sqlite_classes = ["AgentSession"]', "")
  }
  if (config.vars && Object.keys(config.vars).length) {
    lines.push("[vars]")
    for (const [key, value] of Object.entries(config.vars)) lines.push(`${key} = ${quote(value)}`)
    lines.push("")
  }
  return lines.join("\n")
}

function quote(value: string) {
  return JSON.stringify(value)
}
