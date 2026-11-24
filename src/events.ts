import type { RunResult, ToolCall } from "./types.js"

export type AgentEvent =
  | { type: "step"; step: number; agent: string }
  | { type: "message"; step: number; role: "assistant"; text: string; agent: string }
  | { type: "tool_call"; step: number; call: ToolCall; agent: string }
  | {
      type: "tool_result"
      step: number
      call: ToolCall
      ok: boolean
      observation: string
      durationMs: number
      agent: string
    }
  | { type: "error"; step?: number; message: string; fatal: boolean; agent: string }
  | { type: "done"; result: RunResult; agent: string }

export type EventType = AgentEvent["type"]
export type EventOf<T extends EventType> = Extract<AgentEvent, { type: T }>
export type Listener<T extends EventType = EventType> = (event: EventOf<T>) => void | Promise<void>
export type AnyListener = (event: AgentEvent) => void | Promise<void>

/** Small typed emitter. Listener failures never break an agent run. */
export class AgentEvents {
  private readonly listeners = new Map<EventType | "*", Set<Listener | AnyListener>>()

  on<T extends EventType>(type: T, listener: Listener<T>): () => void
  on(type: "*", listener: AnyListener): () => void
  on(type: EventType | "*", listener: Listener | AnyListener): () => void {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener as Listener)
    this.listeners.set(type, set)
    return () => {
      this.listeners.get(type)?.delete(listener as Listener)
    }
  }

  once<T extends EventType>(type: T, listener: Listener<T>): () => void {
    const off = this.on(type, (event) => {
      off()
      return listener(event)
    })
    return off
  }

  off<T extends EventType>(type: T, listener: Listener<T>): void
  off(type: "*", listener: AnyListener): void
  off(type: EventType | "*", listener: Listener | AnyListener): void {
    this.listeners.get(type)?.delete(listener as Listener)
  }

  emit(event: AgentEvent): void {
    for (const listener of this.listeners.get(event.type) ?? []) this.call(listener, event)
    for (const listener of this.listeners.get("*") ?? []) this.call(listener, event)
  }

  private call(listener: Listener | AnyListener, event: AgentEvent) {
    try {
      const result = listener(event as never)
      if (result && typeof (result as Promise<void>).catch === "function") {
        void (result as Promise<void>).catch(() => undefined)
      }
    } catch {
      // Observability must never take down the run.
    }
  }
}

export function events(): AgentEvents {
  return new AgentEvents()
}
