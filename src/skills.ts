import type { ToolDefinition } from "./tool.js"

export interface Skill {
  name: string
  description?: string
  /** Instructions injected into the agent system prompt when the skill is active. */
  instructions: string
  /** Optional tools that become available when the skill is attached. */
  tools?: readonly ToolDefinition[]
  metadata?: Record<string, unknown>
}

export function skill(options: Skill): Skill {
  if (!options.name.trim()) throw new Error("skill requires a name")
  if (!options.instructions.trim()) throw new Error(`skill ${options.name} requires instructions`)
  return options
}

/** Render active skills for a system prompt. */
export function renderSkills(skills: readonly Skill[]): string {
  if (!skills.length) return ""
  return [
    "## Skills",
    "Use these skills when they apply. Follow their instructions exactly.",
    ...skills.map(
      (item) => `### ${item.name}${item.description ? ` — ${item.description}` : ""}\n${item.instructions}`,
    ),
  ].join("\n\n")
}

export function mergeSkillTools(skills: readonly Skill[], tools: readonly ToolDefinition[] = []): ToolDefinition[] {
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  for (const item of skills) for (const tool of item.tools ?? []) byName.set(tool.name, tool)
  return [...byName.values()]
}
