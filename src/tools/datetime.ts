import { tool, type ToolDefinition } from "../tool.js"

export interface DateTimeInput {
  timezone?: string
}

export function datetime(): ToolDefinition<
  DateTimeInput,
  { iso: string; unix: number; timezone: string; local: string }
> {
  return tool({
    name: "datetime",
    description: "Get the current date and time, optionally in an IANA timezone such as Africa/Cairo.",
    input: { timezone: "any" },
    run: (input) => {
      const now = new Date()
      const timezone = input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      let local: string
      try {
        local = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "long", timeZone: timezone }).format(
          now,
        )
      } catch {
        throw new Error(`invalid timezone: ${timezone}`)
      }
      return { iso: now.toISOString(), unix: Math.floor(now.getTime() / 1000), timezone, local }
    },
  })
}
