import { tool, type ToolDefinition } from "../tool.js"

type Token = { type: "number"; value: number } | { type: "name"; value: string } | { type: "op"; value: string }

const functions: Record<string, (...args: number[]) => number> = {
  abs: Math.abs,
  ceil: Math.ceil,
  cos: Math.cos,
  exp: Math.exp,
  floor: Math.floor,
  ln: Math.log,
  log: Math.log10,
  max: (...args) => Math.max(...args),
  min: (...args) => Math.min(...args),
  pow: (a, b) => a ** b,
  round: Math.round,
  sin: Math.sin,
  sqrt: Math.sqrt,
  tan: Math.tan,
}

const constants: Record<string, number> = { e: Math.E, pi: Math.PI }

/** Safe arithmetic evaluator. No eval, no property access, no identifiers except constants/functions. */
export function evaluate(expression: string): number {
  if (expression.length > 1_000) throw new Error("expression is too long")
  const tokens = tokenize(expression)
  let index = 0
  const peek = () => tokens[index]
  const take = () => tokens[index++]

  const expressionValue = (minPrecedence = 0): number => {
    let left = unary()
    for (;;) {
      const token = peek()
      if (!token || token.type !== "op" || !["+", "-", "*", "/", "%", "^"].includes(token.value)) break
      const precedence = token.value === "+" || token.value === "-" ? 1 : token.value === "^" ? 4 : 2
      if (precedence < minPrecedence) break
      take()
      const right = expressionValue(precedence + (token.value === "^" ? 0 : 1))
      if (token.value === "+") left += right
      else if (token.value === "-") left -= right
      else if (token.value === "*") left *= right
      else if (token.value === "/") {
        if (right === 0) throw new Error("division by zero")
        left /= right
      } else if (token.value === "%") {
        if (right === 0) throw new Error("division by zero")
        left %= right
      } else left **= right
    }
    return left
  }

  const unary = (): number => {
    const token = peek()
    if (token?.type === "op" && (token.value === "+" || token.value === "-")) {
      take()
      const value = unary()
      return token.value === "-" ? -value : value
    }
    return primary()
  }

  const primary = (): number => {
    const token = take()
    if (!token) throw new Error("unexpected end of expression")
    if (token.type === "number") return token.value
    if (token.type === "op" && token.value === "(") {
      const value = expressionValue()
      expect(")")
      return value
    }
    if (token.type === "name") {
      const name = token.value.toLowerCase()
      if (name in constants) return constants[name]!
      const fn = functions[name]
      if (!fn) throw new Error(`unknown name: ${token.value}`)
      expect("(")
      const args: number[] = []
      if (peek()?.type !== "op" || peek()?.value !== ")") {
        args.push(expressionValue())
        while (peek()?.type === "op" && peek()?.value === ",") {
          take()
          args.push(expressionValue())
        }
      }
      expect(")")
      if (!args.length) throw new Error(`${token.value} needs at least one argument`)
      return fn(...args)
    }
    throw new Error(`unexpected token: ${token.value}`)
  }

  const expect = (value: string) => {
    const token = take()
    if (!token || token.type !== "op" || token.value !== value) throw new Error(`expected "${value}"`)
  }

  const result = expressionValue()
  if (index !== tokens.length) throw new Error(`unexpected token: ${tokens[index]?.value}`)
  if (!Number.isFinite(result)) throw new Error("result is not finite")
  return result
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < input.length) {
    const char = input[index]!
    if (/\s/.test(char)) {
      index += 1
      continue
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(input.slice(index))
      if (!match) throw new Error(`invalid number at ${index}`)
      tokens.push({ type: "number", value: Number(match[0]) })
      index += match[0].length
      continue
    }
    if (/[a-zA-Z_]/.test(char)) {
      const match = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(input.slice(index))!
      tokens.push({ type: "name", value: match[0] })
      index += match[0].length
      continue
    }
    if ("+-*/%^(),".includes(char)) {
      tokens.push({ type: "op", value: char })
      index += 1
      continue
    }
    throw new Error(`unexpected character: ${char}`)
  }
  return tokens
}

export function calculator(): ToolDefinition<{ expression: string }, number> {
  return tool({
    name: "calculator",
    description:
      "Evaluate a safe arithmetic expression. Supports +, -, *, /, %, ^, parentheses, pi, e, sqrt, abs, round, floor, ceil, sin, cos, tan, log, ln, exp, min, max and pow.",
    input: { expression: "string" },
    run: ({ expression }) => evaluate(expression),
  })
}
