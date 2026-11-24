export type PermissionEffect = "allow" | "ask" | "deny"

export interface PermissionRule {
  /** Tool/action name. Accepts globs such as `read*` or `*`. */
  action: string | readonly string[]
  /** Optional resource/path glob. */
  resource?: string | readonly string[]
  effect: PermissionEffect
}

export interface PermissionCheck {
  action: string
  resource?: string
}

export interface PermissionPolicyOptions {
  defaultEffect?: PermissionEffect
}

/**
 * Claude-Code-style permission rules. The last matching rule wins.
 * A policy with no matching rule uses `defaultEffect` (default: "ask").
 */
export class PermissionPolicy {
  private readonly rules: readonly PermissionRule[]
  private readonly defaultEffect: PermissionEffect

  constructor(rules: readonly PermissionRule[] = [], options: PermissionPolicyOptions = {}) {
    this.rules = rules
    this.defaultEffect = options.defaultEffect ?? "ask"
  }

  check(input: PermissionCheck): PermissionEffect {
    let result: PermissionEffect | undefined
    for (const rule of this.rules) {
      if (!matchesAny(rule.action, input.action)) continue
      if (rule.resource !== undefined && !matchesAny(rule.resource, input.resource ?? "")) continue
      result = rule.effect
    }
    return result ?? this.defaultEffect
  }
}

export function permissions(rules: readonly PermissionRule[], options?: PermissionPolicyOptions): PermissionPolicy {
  return new PermissionPolicy(rules, options)
}

function matchesAny(patterns: string | readonly string[], value: string): boolean {
  const list = typeof patterns === "string" ? [patterns] : patterns
  return list.some((pattern) => glob(pattern, value))
}

function glob(pattern: string, value: string): boolean {
  if (pattern === "*" || pattern === "**") return true
  let source = "^"
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          source += "(?:.*/)?"
          index += 2
        } else {
          source += ".*"
          index += 1
        }
      } else source += "[^/]*"
    } else if (char === "?") source += "[^/]"
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`${source}$`).test(value)
}
