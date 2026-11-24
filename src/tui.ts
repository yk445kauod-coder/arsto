import { emitKeypressEvents } from "node:readline"
import { createInterface as createPromptInterface } from "node:readline/promises"
import type { Agent } from "./agent.js"
import type { AgentEvent } from "./events.js"

export interface TuiOptions {
  title?: string
}

interface Line {
  text: string
  tone: "plain" | "you" | "agent" | "tool" | "error" | "muted" | "lime" | "amber"
}

interface TuiState {
  lines: Line[]
  input: string
  status: string
  busy: boolean
  spinner: number
  steps: number
  toolCalls: number
  tokens: number
  model: string
  name: string
  controller?: AbortController
}

const ESC = "\x1b["
const RESET = "\x1b[0m"
const DIM = "\x1b[38;2;101;115;107m"
const LIME = "\x1b[38;2;200;244;100m"
const AMBER = "\x1b[38;2;255;180;95m"
const ROSE = "\x1b[38;2;255;126;146m"
const IVORY = "\x1b[38;2;243;240;231m"
const BOLD = "\x1b[1m"

export async function runTui(agent: Agent, options: TuiOptions = {}): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return runPlain(agent, options)
  const state: TuiState = {
    lines: [
      { text: "Ask anything. The agent can use its tools and will show every step.", tone: "muted" },
      { text: "", tone: "plain" },
    ],
    input: "",
    status: "ready",
    busy: false,
    spinner: 0,
    steps: 0,
    toolCalls: 0,
    tokens: 0,
    model: agent.model.name,
    name: agent.name,
  }
  let closed = false
  const stdout = process.stdout
  const stdin = process.stdin

  const cleanup = () => {
    if (closed) return
    closed = true
    if (timer) clearInterval(timer)
    stdin.setRawMode?.(false)
    stdin.pause()
    stdout.write(`${ESC}?25h${ESC}?1049l`)
  }

  stdout.write(`${ESC}?1049h${ESC}?25l`)
  emitKeypressEvents(stdin)
  stdin.setRawMode?.(true)
  stdin.resume()

  const render = () => {
    const width = Math.max(48, Math.min(stdout.columns ?? 80, 120))
    const height = Math.max(16, stdout.rows ?? 24)
    stdout.write(`${ESC}H${ESC}2J${renderFrame(state, width, height)}`)
  }

  const run = async (text: string) => {
    state.busy = true
    state.status = "thinking"
    state.steps = 0
    state.toolCalls = 0
    state.lines.push({ text: `you  ${text}`, tone: "you" })
    state.controller = new AbortController()
    render()
    try {
      for await (const event of agent.stream(text, { signal: state.controller.signal })) {
        applyEvent(state, event)
        render()
      }
      if (state.status === "thinking") state.status = "ready"
    } catch (error) {
      state.lines.push({ text: `error  ${error instanceof Error ? error.message : String(error)}`, tone: "error" })
      state.status = "error"
    } finally {
      state.busy = false
      state.controller = undefined
      if (state.status === "thinking") state.status = "ready"
      render()
    }
  }

  const timer = setInterval(() => {
    if (!state.busy) return
    state.spinner = (state.spinner + 1) % 4
    render()
  }, 120)

  return new Promise<void>((resolve) => {
    const finish = () => {
      cleanup()
      stdout.write(`\n${LIME}✦${RESET} ${BOLD}Arsto${RESET} ${DIM}session closed${RESET}\n`)
      resolve()
    }
    const onKey = (sequence: string, key: { name?: string; ctrl?: boolean; meta?: boolean }) => {
      if (key.ctrl && key.name === "c") {
        if (state.busy) {
          state.status = "stopped"
          state.busy = false
          state.controller?.abort()
          render()
        } else {
          stdin.off("keypress", onKey)
          finish()
        }
        return
      }
      if (key.ctrl && key.name === "l") {
        state.lines = []
        render()
        return
      }
      if (key.ctrl && key.name === "u") {
        state.input = ""
        render()
        return
      }
      if (key.name === "backspace") {
        state.input = state.input.slice(0, -1)
        render()
        return
      }
      if (key.name === "return") {
        const text = state.input.trim()
        state.input = ""
        if (text && !state.busy) void run(text)
        else render()
        return
      }
      if (key.name === "escape") {
        if (state.busy) {
          state.status = "stopped"
          state.busy = false
          state.controller?.abort()
        }
        render()
        return
      }
      if (key.ctrl || key.meta) return
      if (sequence && !sequence.startsWith("\x1b")) {
        state.input += sequence
        render()
      }
    }
    stdin.on("keypress", onKey)
    render()
    stdout.on("resize", render)
  })
}

export function applyEvent(state: TuiState, event: AgentEvent): void {
  if (event.type === "step") {
    state.steps = event.step
    state.status = `thinking · step ${event.step}`
  } else if (event.type === "message") {
    if (event.text.trim()) state.lines.push({ text: `agent  ${event.text}`, tone: "agent" })
    state.status = "composing"
  } else if (event.type === "tool_call") {
    state.toolCalls += 1
    state.lines.push({
      text: `tool   ${event.call.name} ${truncate(JSON.stringify(event.call.input), 100)}`,
      tone: "tool",
    })
    state.status = `tool · ${event.call.name}`
  } else if (event.type === "tool_result") {
    state.lines.push({
      text: `       ${event.ok ? "↳" : "✕"} ${truncate(event.observation, 160)}  ${DIM}${event.durationMs}ms${RESET}`,
      tone: event.ok ? "muted" : "error",
    })
    state.status = "thinking"
  } else if (event.type === "error") {
    state.lines.push({ text: `error  ${event.message}`, tone: "error" })
  } else if (event.type === "done") {
    state.status = event.result.status
    state.steps = event.result.steps
    state.toolCalls = event.result.toolCalls
    state.tokens = event.result.usage.totalTokens
    if (!state.lines.some((line) => line.tone === "agent" && line.text.includes(String(event.result.output)))) {
      const output = String(event.result.output ?? "").trim()
      if (output) state.lines.push({ text: `agent  ${output}`, tone: "agent" })
    }
  }
}

export function renderFrame(state: TuiState, width: number, height: number): string {
  const inner = width - 4
  const headerLeft = `${BOLD}✦ ARSTO${RESET} ${DIM}${state.name}${RESET}`
  const headerRight = `${DIM}${truncate(state.model, 34)}${RESET}`
  const top = `${LIME}╭─${RESET} ${headerLeft} ${DIM}${"─".repeat(Math.max(1, inner - visible(headerLeft) - visible(headerRight) - 4))}${RESET} ${headerRight} ${LIME}─╮${RESET}`
  const inputLine = `${LIME}›${RESET} ${state.input}${state.busy ? "" : `${DIM}▌${RESET}`}`
  const status = `${state.busy ? `${AMBER}${"⠋⠙⠹⠸"[state.spinner] ?? "⠋"}${RESET}` : `${LIME}●${RESET}`} ${state.status}  ${DIM}steps ${state.steps} · tools ${state.toolCalls} · ${state.tokens} tokens${RESET}`
  const hints = `${DIM}enter send · ctrl+l clear · ctrl+c quit${RESET}`
  const bottom = `${LIME}╰─${RESET} ${status} ${DIM}${"─".repeat(Math.max(1, inner - visible(status) - visible(hints) - 4))}${RESET} ${hints} ${LIME}─╯${RESET}`
  const bodyHeight = height - 5
  const wrapped: string[] = []
  for (const line of state.lines) {
    const prefix = tonePrefix(line.tone)
    for (const part of wrapPlain(line.text, inner - 2)) wrapped.push(`${prefix}${part}${RESET}`)
  }
  const visibleLines = wrapped.slice(-bodyHeight)
  const body: string[] = []
  for (const line of visibleLines) body.push(`${LIME}│${RESET} ${padAnsi(line, inner)} ${LIME}│${RESET}`)
  while (body.length < bodyHeight) body.push(`${LIME}│${RESET} ${" ".repeat(inner)} ${LIME}│${RESET}`)
  const composer = `${LIME}│${RESET} ${padAnsi(inputLine, inner)} ${LIME}│${RESET}`
  return [
    top,
    ...body,
    `${LIME}├${RESET}${DIM}${"─".repeat(width - 2)}${RESET}${LIME}┤${RESET}`,
    composer,
    bottom,
  ].join("\n")
}

function tonePrefix(tone: Line["tone"]): string {
  if (tone === "you") return `${IVORY}${BOLD}`
  if (tone === "agent") return `${IVORY}`
  if (tone === "tool") return `${AMBER}`
  if (tone === "error") return `${ROSE}`
  if (tone === "muted") return `${DIM}`
  if (tone === "lime") return `${LIME}`
  if (tone === "amber") return `${AMBER}`
  return ""
}

function wrapPlain(text: string, width: number): string[] {
  if (width <= 4) return [text]
  const words = stripAnsi(text).split(/\s+/)
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    if (!word) continue
    if (!current) current = word
    else if (visible(current) + 1 + visible(word) <= width) current += ` ${word}`
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.length ? lines : [""]
}

function padAnsi(text: string, width: number): string {
  const length = visible(text)
  if (length >= width) return `${text}${RESET}`
  return `${text}${" ".repeat(width - length)}`
}

function visible(text: string): number {
  return stripAnsi(text).length
}

function stripAnsi(text: string): string {
  return text.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "")
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

async function runPlain(agent: Agent, options: TuiOptions): Promise<void> {
  const readline = createPromptInterface({ input: process.stdin, output: process.stdout })
  console.log(`${LIME}✦ ARSTO${RESET} ${DIM}${agent.name}${RESET} · plain mode · type exit to quit`)
  try {
    for (;;) {
      const line = await readline.question(`${LIME}›${RESET} `)
      const text = line.trim()
      if (!text) continue
      if (text === "exit" || text === "quit") break
      let printed = false
      for await (const event of agent.stream(text)) {
        if (event.type === "message" && event.text.trim()) {
          console.log(event.text)
          printed = true
        }
        if (event.type === "tool_call") console.log(`${AMBER}⚡ ${event.call.name}${RESET}`)
        if (event.type === "tool_result") console.log(`${DIM}  ↳ ${truncate(event.observation, 200)}${RESET}`)
        if (event.type === "done" && !printed) console.log(String(event.result.output ?? ""))
      }
    }
  } finally {
    readline.close()
    void options
  }
}
