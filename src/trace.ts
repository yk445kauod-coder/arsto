import type { RunResult, TraceEvent } from "./types.js"

export interface TraceOptions {
  maxEvents?: number
}

/** Records a full run as JSON-serializable events. */
export class Tracer {
  readonly events: TraceEvent[] = []
  private readonly maxEvents: number

  constructor(options: TraceOptions = {}) {
    this.maxEvents = options.maxEvents ?? 10_000
  }

  record(type: string, data?: unknown, step?: number): TraceEvent {
    const event: TraceEvent = {
      type,
      time: Date.now(),
      ...(step === undefined ? {} : { step }),
      ...(data === undefined ? {} : { data }),
    }
    if (this.events.length < this.maxEvents) this.events.push(event)
    return event
  }

  get(): TraceEvent[] {
    return this.events
  }

  toJSON(): string {
    return JSON.stringify(this.events, null, 2)
  }
}

export function trace(options?: TraceOptions): Tracer {
  return new Tracer(options)
}

/** Renders a run (or a raw trace) as readable console output. */
export function printTrace(run: RunResult | readonly TraceEvent[], options: { write?: boolean } = {}): string {
  const isEvents = Array.isArray(run)
  const events = isEvents ? (run as readonly TraceEvent[]) : (run as RunResult).trace
  const lines = events.map((event) => {
    const step = event.step === undefined ? "" : `[step ${event.step}] `
    const data = event.data === undefined ? "" : ` ${format(event.data)}`
    return `${step}${event.type}${data}`
  })
  const header = isEvents
    ? `trace (${events.length} events)`
    : `run ${(run as RunResult).status} · ${(run as RunResult).steps} step(s) · ${(run as RunResult).toolCalls} tool call(s) · ${(run as RunResult).usage.totalTokens} token(s)`
  const text = [header, ...lines].join("\n")
  if (options.write !== false) console.log(text)
  return text
}

function format(value: unknown): string {
  if (typeof value === "string") return value
  try {
    const text = JSON.stringify(value)
    return text.length > 300 ? `${text.slice(0, 297)}...` : text
  } catch {
    return String(value)
  }
}
