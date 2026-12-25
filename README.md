# Arsto

<p align="center"><img src="brand/banner.svg" alt="arsto - from an idea to a working agent" width="100%"></p>

**The easiest way to go from an idea to a working AI agent.**

Arsto is a small, readable TypeScript library for building and running agents with tools, memory, planning, swarms, streaming, tracing and safety rails. It ships with no runtime framework and no required API key.

- Works on Node 20.19+ and in modern browsers.
- ESM and CJS builds with full types.
- Zero required runtime dependencies. Zod is an optional peer for schemas.
- Default provider is the keyless `gateway()`; swap in any OpenAI-compatible endpoint or your own function.

```js
import { Agent, tool, providers } from "arsto"

const getWeather = tool({
  name: "get_weather",
  description: "Get weather for a city",
  input: { city: "string" },
  run: async ({ city }) => ({ temp: 29, city }),
})

const agent = new Agent({
  name: "helper",
  instructions: "You are a helpful assistant.",
  model: providers.gateway(),
  tools: [getWeather],
})

const res = await agent.run("What's the weather in Alexandria?")
console.log(res.output)
```

## Install

```sh
npm install arsto
# optional, for schemas:
npm install zod
```

## 60-second quickstart

```js
import { Agent, providers } from "arsto"

const agent = new Agent({
  instructions: "Answer in one short sentence.",
  model: providers.gateway(),
})

const result = await agent.run("What is an AI agent?")
console.log(result.output)
```

Every run returns:

```ts
{
  output: string,
  steps: number,
  toolCalls: number,
  usage: { inputTokens, outputTokens, totalTokens, costUsd? },
  trace: TraceEvent[],
  status: "done" | "max_steps" | "timeout" | "aborted" | "error",
  error?: string
}
```

## Concepts

### Agent

An `Agent` owns a provider, instructions, tools and optional memory. Its run loop is:

1. Build the conversation and tool specs.
2. Ask the model for a reply.
3. If it chose a tool, execute it and feed the observation back.
4. Repeat until the model answers or a guard stops the run.

```js
const agent = new Agent({
  name: "researcher",
  instructions: "Be precise.",
  model: providers.gateway(),
  tools: [/* ... */],
  memory: /* ... */,
  maxSteps: 10,
  timeoutMs: 120_000,
  maxToolCalls: 20,
  maxCostTokens: 100_000,
  requireApproval: ["write_file"],
  planner: true,
})

const result = await agent.run("Summarize this page.", {
  maxSteps: 6,
  timeoutMs: 30_000,
  signal: abortController.signal,
})

for await (const event of agent.stream("Another question")) {
  console.log(event.type)
}
```

### Tool

A tool is a name, description, input contract and a `run` function. The input can be a tiny shorthand object or any Zod/Standard Schema.

```js
import { tool } from "arsto"

const search = tool({
  name: "search_notes",
  description: "Search local notes",
  input: { query: "string", limit: "number" },
  run: async ({ query, limit }) => ({ query, limit, results: [] }),
})
```

Shorthand types: `"string" | "number" | "boolean" | "object" | "array" | "any"`.

Zod works with v3 and v4:

```js
import { z } from "zod"

const refund = tool({
  name: "refund",
  description: "Refund an order",
  input: z.object({ orderId: z.string(), cents: z.number().int().positive() }),
  run: async ({ orderId, cents }) => ({ orderId, cents }),
})
```

Tool failures never crash the loop. The error text is returned to the model as an observation so it can recover. Invalid input is reported the same way.

### Provider

A provider is one async function:

```ts
generate({ messages, tools, config, signal }) => {
  text: string
  toolCalls?: { id, name, input }[]
  usage?: { inputTokens, outputTokens, totalTokens }
}
```

Built-ins:

| Provider                                                 | Use                                              |
| -------------------------------------------------------- | ------------------------------------------------ |
| `providers.gateway()`                                    | Default, no API key, prompt-based tool protocol  |
| `providers.openaiCompatible({ baseURL, apiKey, model })` | Any OpenAI-style endpoint with native tool calls |
| `providers.custom(fn)`                                   | Wrap your own async function                     |
| `providers.mock(script)`                                 | Deterministic tests and demos                    |

```js
const local = providers.openaiCompatible({
  baseURL: "http://localhost:11434/v1",
  model: "llama3.1",
})

const fromFunction = providers.custom(async ({ messages }) => ({
  text: `last message: ${messages.at(-1)?.content}`,
}))
```

### Memory

Memory is a tiny interface: `get()` and `add(message)`. Adapters are included:

```js
import { memory } from "arsto"

const conversation = memory.shortTerm({ maxTokens: 4000, maxMessages: 40 })

const durable = memory.summary({
  model: providers.gateway(),
  maxTokens: 3000,
  keepRecent: 6,
})

const store = memory.jsonFile("./.arsto") // Node
const browserStore = memory.localStorage("my-app")
const memoryFromStore = memory.storeMemory(store, "chat", { maxMessages: 100 })
```

`shortTerm` trims old turns with a token estimate. `summary` replaces old turns with a model-written summary. A `VectorMemory` hook interface is exported for vector search, but Arsto ships no embedding implementation.

### Team

```js
import { Agent, Team, handoff, providers } from "arsto"

const lead = new Agent({ name: "lead", model: providers.gateway() })
const writer = new Agent({ name: "writer", model: providers.gateway() })
const critic = new Agent({ name: "critic", model: providers.gateway() })

const team = new Team({
  agents: [lead, writer, critic],
  mode: "supervisor", // "sequential" | "parallel" | "supervisor"
})

const result = await team.run("Draft and review a launch note.")
console.log(result.output, result.runs, result.context)
```

- **sequential**: a pipeline; each agent receives the previous output.
- **parallel**: fan out the same input and merge the answers.
- **supervisor**: the first agent gets `delegate_to_<worker>` tools and aggregates.

`handoff(otherAgent)` creates a tool that transfers control to another agent:

```js
const support = new Agent({ name: "support", model: providers.gateway() })
const billing = new Agent({ name: "billing", model: providers.gateway() })

const front = new Agent({
  name: "front",
  model: providers.gateway(),
  tools: [handoff(billing)],
})
```

Every agent shares a writable blackboard. Tools receive it as `context.shared`:

```js
const remember = tool({
  name: "remember",
  description: "Store a fact",
  input: { fact: "string" },
  run: ({ fact }, ctx) => {
    ctx.shared?.set("fact", fact)
    return "stored"
  },
})
```

### Guards

```js
const agent = new Agent({
  model: providers.gateway(),
  maxSteps: 10, // default 10
  timeoutMs: 120_000, // default 120s
  maxToolCalls: 20, // default 20
  maxCostTokens: 100_000, // estimated token budget
  requireApproval: "write_file",
  inputValidator: (messages) => messages.length > 0,
  outputValidator: (text) => text.length < 10_000 || "too long",
})
```

`requireApproval` accepts a tool name, a function, or a list. A denied tool returns an observation to the model instead of running.

Repeated identical tool calls are detected. The first repeat is nudged; a second ignored repeat stops the run.

### Structured output

Pass a Zod schema to `run`:

```js
import { z } from "zod"

const Person = z.object({ name: z.string(), age: z.number().int() })
const result = await agent.run("Extract the person.", { schema: Person })

if (result.status === "done") {
  result.output // typed as { name: string; age: number }
}
```

Arsto parses fenced JSON, prose-wrapped JSON and array roots, validates the value, and retries with a correction message when validation fails. `structuredRetries` controls the retry count (default 2).

### Planner

```js
const agent = new Agent({
  model: providers.gateway(),
  planner: true, // or { maxReplans: 2, instructions: "..." }
})
```

The agent asks for a short JSON plan first, injects it into the conversation, and asks for a repaired plan when a tool fails.

### Built-in tools

```js
import { calculator, datetime, httpFetch, readFile, webSearch, writeFile } from "arsto/tools"

calculator() // safe arithmetic, no eval
datetime() // ISO + localized time
httpFetch({ allowlist: ["en.wikipedia.org"] })
readFile({ baseDir: "./notes" })
writeFile({ baseDir: "./notes" })
webSearch({
  search: async (query, { limit }) => [{ title, url, snippet }],
})
```

`httpFetch` blocks localhost and private network hosts by default and enforces its allowlist. File tools reject paths that escape their base directory. `webSearch` never calls a vendor itself; you supply the implementation.

### Events and trace

```js
agent.on("tool_call", (event) => console.log(event.call.name))
agent.on("tool_result", (event) => console.log(event.ok, event.observation))
agent.onAny((event) => metrics.push(event.type))

const result = await agent.run("...")
console.log(printTrace(result)) // also prints to the console
```

Event types: `step`, `tool_call`, `tool_result`, `message`, `error`, `done`.

## CLI

```sh
npx arsto init              # writes ./agent.js
npx arsto chat ./agent.js   # interactive REPL
npx arsto --help
```

`arsto init` refuses to overwrite an existing `agent.js`.

## How the gateway tool protocol works

The default gateway accepts one prompt string and has no native tool-calling field. Arsto therefore renders the instructions, tool specs and conversation into one prompt and requires one of these JSON objects:

```json
{ "action": "tool", "tool": "get_weather", "input": { "city": "Alexandria" } }
```

```json
{ "action": "final", "answer": "It is 29°C and clear in Alexandria." }
```

Parsing is deliberately forgiving:

1. Try fenced code blocks.
2. Try the whole reply.
3. Scan balanced `{...}` objects, ignoring braces inside strings.
4. Validate the object's shape.
5. On failure, append the parse error and retry up to 2 more times.
6. After three failed replies the run fails with a clear error instead of inventing an answer.

The protocol is implemented in `providers/prompt.ts`; the HTTP wrapper with timeouts and exponential backoff is `providers/http.ts`.

## Reliability rules

- Tool errors and invalid inputs become observations; the loop does not crash.
- Every network call has a timeout and retries with backoff.
- Step, time, tool-call and token budgets are enforced.
- Abort signals are honoured.
- A run always returns a status and a trace, even on failure.
- The mock provider never invents a response after its script is exhausted.

## Apps, connectors and environments

Arsto is a framework, not a connector vendor. Apps live outside the core, and every connector is a normal tool. There are five ways to connect:

1. **Composio** — one API key unlocks a live catalog of thousands of apps with managed OAuth.
2. **MCP servers** — any streamable-HTTP MCP server: `mcpTools({ url, headers })`.
3. **OAuth 2.0** — bring your own client id/secret with `oauth2()` and `oauthConnector()`.
4. **REST/HTTP** — wrap any environment, internal service or webhook with `httpConnector()`.
5. **Custom tools** — write a `tool()` and run anywhere.

The GUI ships a catalog at `/v1/connectors` with apps, MCP servers, categories, auth modes and logos. It merges 2,200+ latest servers from the public MCP registry with curated apps; add `COMPOSIO_API_KEY` to also load the full Composio toolkit catalog. The framework never pays for connectors or credentials: builders bring their own keys, OAuth apps and tokens. The hosted worker is a reference deployment, not a paid connector proxy.

```sh
curl https://arsto.shade-microraptor.workers.dev/v1/connectors
curl -X POST https://arsto.shade-microraptor.workers.dev/v1/connectors/github/connect \
  -H 'content-type: application/json' -d '{"token":"ghp_..."}'
```

### Host on Cloudflare Workers

```sh
cd packages/arsto
npm run build
npx wrangler secret put COMPOSIO_API_KEY   # optional; enables the live multi-thousand-app catalog
npx wrangler deploy
```

Set `AI` in `wrangler.toml` (already configured) and visit the printed `*.workers.dev` or custom-domain URL. `--temporary` deploys are useful for a quick preview but expire; use a claimed account or your own for a stable URL. The Worker serves the GUI, `/v1/agents`, `/v1/workflows`, `/v1/integrations`, `/v1/connectors`, `/run`, `/stream`, `/reset`, `/history` and the AgentSession Durable Object.

## API reference

### Root exports

`Agent`, `tool`, `providers`, `memory`, `tools`, `Team`, `handoff`, `delegate`, `Context`, `AgentEvents`, `events`, `Tracer`, `trace`, `printTrace`, `requireApproval`, `parseJsonText`, `structuredInstructions`, `validateStructured`, `StructuredOutputError`, `composio`, `mcpTools`, `oauth2`, `oauthConnector`, `pkce`, `fallbackCatalog`, `mcpRegistry`, `cachedMcpRegistry`, `MCP_REGISTRY_URL`.

Types: `AgentOptions`, `RunOptions`, `RunResult`, `RunStatus`, `Message`, `ToolCall`, `ToolDefinition`, `ToolOptions`, `ToolContext`, `InputSchema`, `SchemaLike`, `Provider`, `ProviderRequest`, `ProviderResponse`, `Usage`, `TeamOptions`, `TeamResult`, `PlannerOptions`, `Plan`, `GuardOptions`, `ApprovalHook`, `Validator`, `TraceEvent`, `StructuredSchema`.

### `new Agent(options)`

| Option            | Default   | Meaning                                      |
| ----------------- | --------- | -------------------------------------------- |
| `name`            | `"agent"` | Name used in events and handoff tool names   |
| `instructions`    | `""`      | System instructions                          |
| `model`           | required  | A `Provider`                                 |
| `tools`           | `[]`      | `ToolDefinition[]`                           |
| `memory`          | none      | Any object with `get()` and `add(message)`   |
| `context`         | none      | Shared blackboard, plain object or `Context` |
| `maxSteps`        | `10`      | Maximum model turns                          |
| `timeoutMs`       | `120000`  | Wall-clock budget                            |
| `maxToolCalls`    | `20`      | Maximum tool executions                      |
| `maxCostTokens`   | none      | Estimated total-token budget                 |
| `requireApproval` | none      | Tool name, approval function, or list        |
| `inputValidator`  | none      | `(messages) => boolean \| string \| void`    |
| `outputValidator` | none      | `(text) => boolean \| string \| void`        |
| `planner`         | none      | `true` or `PlannerOptions`                   |
| `onEvent`         | none      | Any-event listener                           |

`agent.run(input, options)` accepts a string, a `Message`, or a `Message[]`. Extra run options: `memory`, `signal`, `tracer`, `schema`, `structuredRetries` and every guard above. `agent.stream(input, options)` yields the same events and returns the `RunResult`.

### `tool(options)`

`tool({ name, description, input?, output?, run, metadata? })` returns a `ToolDefinition`. `input` is a shorthand object or a Zod/Standard Schema. `run(input, context)` may return a value or `{ output, observation?, metadata? }`. Invalid input and thrown errors become model observations.

### Providers

```ts
providers.gateway({ endpoint?, temperature?, maxTokens?, timeoutMs?, retries?, fetch?, instructions? })
providers.openaiCompatible({ baseURL, apiKey?, model, headers?, temperature?, maxTokens?, timeoutMs?, retries?, fetch?, organization? })
providers.custom((request) => response | string)
providers.mock(script, { repeatLast? })
```

### Memory

```ts
memory.shortTerm({ maxTokens?, maxMessages?, initial?, store?, key?, preserveSystem? })
memory.summary({ model, maxTokens?, keepRecent?, initial?, instructions? })
memory.inMemory(initial?)
memory.jsonFile(directory | { directory, pretty? })
memory.localStorage(prefix?)
memory.storeMemory(store, key?, { maxMessages? })
```

### Teams and planning

```ts
new Team({ agents, mode?: "sequential" | "parallel" | "supervisor", name?, context? })
team.run(input, { signal?, maxSteps?, context? })
handoff(agent, { name?, description? })
delegate(agent, { context? })
createPlan({ model, input, context?, instructions?, signal? })
replan({ model, input, plan, error, context?, signal? })
```

### Connectors

```ts
import { composio, composioTools } from "arsto/composio"
import { mcpTools } from "arsto/mcp"
import { oauth2, oauthConnector, pkce } from "arsto/oauth"
import { connectorTools, httpConnector, slackConnector, githubConnector, webhookConnector } from "arsto/integrations"
import { fallbackCatalog, mcpRegistry, cachedMcpRegistry, MCP_SERVERS, mapComposioToolkit } from "arsto/catalog"

const client = composio({ apiKey: process.env.COMPOSIO_API_KEY, userId: "user_123" })
const tools = await composioTools({
  apiKey: process.env.COMPOSIO_API_KEY,
  userId: "user_123",
  toolkits: ["gmail", "notion"],
})
const curated = fallbackCatalog() // 71 apps + 16 MCP servers, no network
const liveMcp = await mcpRegistry({ max: 2200 }) // latest servers, paginated
const cached = await cachedMcpRegistry() // 5-minute cache
```

`composio.toolkits()` follows pagination across the whole live catalog. `connectorTools(connector, { credentials, fetch })` turns native connector actions into tools with permission metadata. `oauthConnector()` returns a ready connector with `authorizationUrl` and `request` actions; store the token under the connector's credential name.

### Built-in tools from `arsto/tools`

```ts
calculator()
datetime()
httpFetch({ allowlist?, timeoutMs?, maxBytes?, fetch?, blockPrivate? })
readFile({ baseDir?, maxBytes? })
writeFile({ baseDir? })
webSearch({ search(query, { limit, signal }), name?, description? })
```

### Status values

`done`, `max_steps`, `timeout`, `aborted`, `error`. A tool-call or token budget stop uses `max_steps` with an explanatory `error` string.

## FAQ

**Do I need an API key?** No. `providers.gateway()` is the default and needs none. For production, `providers.openaiCompatible()` is recommended.

**Does it work in the browser?** Yes, the core, providers and memory APIs use web-standard `fetch`, `AbortSignal` and `localStorage`. Node-only adapters (`jsonFile`, file tools, CLI) are loaded lazily or live behind `arsto/tools`.

**Can I use Zod v3 and v4?** Yes. Both expose `safeParse`; Standard Schema is also supported.

**How do I add a model?** Use `openaiCompatible` for OpenAI-style APIs or `custom` for anything else.

**What happens if the model keeps calling the same tool?** The first identical repeat is nudged with an observation; a second ignored repeat stops the run with `status: "error"`.

**Can I persist conversations?** `memory.jsonFile()` in Node, `memory.localStorage()` in browsers, or implement the three-method `Store` interface.

**Is streaming token-by-token?** `agent.stream()` streams agent events (steps, tool calls, observations, final answer). Deltas depend on the provider; the gateway protocol is one JSON reply at a time.

## Development

```sh
cd packages/arsto
npm install --workspaces=false
npm test
npm run typecheck
npm run build
npm run lint
```

Run the examples after building:

```sh
node examples/hello-agent.mjs
node examples/standalone-agent.mjs
node examples/research-swarm.mjs
```

## License

MIT

---

Built by [Egytronic](https://egytronic.pages.dev/) — Youssef Khamis Ibrahim
