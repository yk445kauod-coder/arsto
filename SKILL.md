---
name: arsto
description: Build, run, test and deploy self-hosted AI agents with the Arsto TypeScript library. Use when a user asks for an AI agent, multi-agent team, agent workflow, tool-using assistant, RAG app, MCP integration, or a Cloudflare Worker agent.
---

# Arsto skill

Arsto is an npm library, not a SaaS. Everything runs in the user's process. Do not invent a hosted Arsto API.

## Install

```bash
npm install arsto
# optional Zod schemas
npm install zod
```

Node 18+, modern browsers, and Cloudflare Workers are supported. The root import is browser-safe.

## Minimal agent

```ts
import { Agent, providers, tool } from "arsto"

const weather = tool({
  name: "get_weather",
  description: "Get weather for a city",
  input: { city: "string" },
  run: async ({ city }) => ({ city, temp: 29 }),
})

const agent = new Agent({
  name: "helper",
  instructions: "You are a helpful assistant.",
  model: providers.openaiCompatible({
    baseURL: process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: process.env.ARSTO_API_KEY ?? "local",
    model: process.env.ARSTO_MODEL ?? "llama3.1",
  }),
  tools: [weather],
})

const result = await agent.run("Weather in Alexandria?")
console.log(result.output, result.status)
```

Always inspect `result.status`. Valid statuses: `done`, `max_steps`, `timeout`, `aborted`, `error`.

## Providers

- `providers.openaiCompatible({ baseURL, apiKey?, model })` — OpenAI, Ollama, vLLM, OpenRouter, Groq, etc.
- `providers.workersAI({ binding })` — Cloudflare Workers AI, no API key, no egress.
- `providers.gateway({ endpoint })` — any prompt-protocol gateway. `endpoint` is required; the old Vivorax gateway is gone.
- `providers.custom(async ({ messages, tools }) => response)` — wrap any function.
- `providers.mock([...])` — deterministic tests.

Never hardcode API keys. Read them from env or bindings.

## Tools

```ts
tool({
  name: "search",
  description: "Search tickets",
  input: { query: "string", limit: "any" }, // or z.object(...)
  permissions: { action: "read", resource: "tickets" },
  run: async (input, context) => results,
})
```

Tool failures are returned to the model as observations. They do not crash the loop. Use `inputJsonSchema` with raw JSON Schema when proxying external tools.

## Coding-agent workspace

```ts
import { nodeWorkspace, workspaceTools, shellTool } from "arsto/workspace"

const workspace = nodeWorkspace(process.cwd())
const tools = [...workspaceTools(workspace), shellTool({ cwd: process.cwd() })]
```

Tools: `read_file`, `write_file`, `edit_file`, `list_files`, `delete_file`, `search_files`, `shell`.
Use `MemoryWorkspace` in browsers/Workers/tests.

## Permissions

```ts
import { permissions } from "arsto"

const policy = permissions(
  [
    { action: "read", effect: "allow" },
    { action: "write", resource: "src/**", effect: "allow" },
    { action: "write", resource: "**/.env", effect: "deny" },
    { action: "shell", effect: "ask" },
  ],
  { defaultEffect: "deny" },
)
```

Pass `permissions: policy` and `requireApproval: async ({ tool, input }) => boolean`.

## Stateful graphs (LangGraph-style)

Use `StateGraph` for cycles, checkpoints, time travel or human approval.

```ts
import { END, StateGraph, interrupt } from "arsto/graph"

const graph = new StateGraph<{ approved?: boolean; log: string[] }>({
  reducers: { log: (a, b) => [...a, ...b] },
})
  .addNode("draft", () => ({ log: ["draft"] }))
  .addNode("approve", (state) => {
    if (!state.approved) interrupt({ question: "Publish?" })
    return { log: ["published"] }
  })
  .addEdge("draft", "approve")
  .addEdge("approve", END)
  .compile()

const paused = await graph.invoke({ log: [] }, { threadId: "job-1" })
// paused.status === "interrupted"
const done = await graph.resume("job-1", { approved: true })
```

`memoryCheckpointer()` is local; `storageCheckpointer(storage)` works with Durable Objects/KV.

## DAG workflows

```ts
import { Workflow, transform, merge } from "arsto/workflow"

const flow = new Workflow({
  nodes: [
    transform("clean", (x) => String(x).trim()),
    transform("a", (x) => `a:${x}`),
    transform("b", (x) => `b:${x}`),
    merge("both", (values) => Object.values(values).join("+")),
  ],
  edges: [
    { from: "clean", to: "a" },
    { from: "clean", to: "b" },
    { from: "a", to: "both" },
    { from: "b", to: "both" },
  ],
})

const result = await flow.run("hello")
```

## Memory

```ts
import { memory } from "arsto"

memory.shortTerm({ maxTokens: 6000, store: memory.jsonFile("./.arsto") })
memory.summary({ model, keepRecent: 4 })
memory.inMemory()
memory.localStorage()
```

## Teams

```ts
import { Team, handoff } from "arsto"

const team = new Team({ agents: [researcher, writer], mode: "supervisor" })
await team.run("Research and write a brief", { context: { tenant: "acme" } })
```

Modes: `sequential`, `parallel`, `supervisor`. `handoff(agent)` makes a transfer tool. Context is a shared blackboard available as `context.shared`.

## RAG

```ts
import { rag, openaiEmbeddings } from "arsto/rag"

const kb = rag({ embed: openaiEmbeddings({ apiKey: process.env.OPENAI_API_KEY }) })
await kb.add("Arsto is a self-hosted agent runtime.", { source: "docs" })
const tools = [kb.asTool()]
```

Implement `VectorStore` for Qdrant, pgvector or Cloudflare Vectorize.

## MCP client

```ts
import { mcpTools } from "arsto/mcp"

const tools = await mcpTools({ url: "https://mcp.example.com/mcp" })
```

## Connectors and apps

Composio is a first-class app layer. One session unlocks thousands of toolkits with managed OAuth:

```ts
import { composioTools } from "arsto/composio"

const tools = await composioTools({
  apiKey: process.env.COMPOSIO_API_KEY,
  userId: "user_123",
  // optional: only these apps
  toolkits: ["github", "gmail", "slack"],
})
```

Or use the client directly for search, execution and proxy calls:

```ts
import { composio } from "arsto/composio"

const client = composio({ apiKey: process.env.COMPOSIO_API_KEY, userId: "user_123" })
const session = await client.session() // session_id + optional MCP url/headers
const found = await client.search("send an email")
const result = await client.execute("GMAIL_SEND_EMAIL", { to: "...", subject: "...", body: "..." })
```

Built-in connectors for the long tail: HTTP, Slack, GitHub, webhooks.

```ts
import { connectorTools, ConnectorRegistry, environment, githubConnector, slackConnector } from "arsto/integrations"

const registry = new ConnectorRegistry([githubConnector(), slackConnector()])
const tools = registry.tools(["slack"])

const env = environment({
  name: "production",
  variables: { API_HOST: "https://api.example.com" },
  connectors: registry,
})
```

Use `MemoryCredentials` or `envCredentials()`. Prefer Composio for OAuth-heavy apps; use `httpConnector`/`proxyExecute` for anything not wrapped.

For any app with your own OAuth client, use the provider-neutral OAuth helper:

```ts
import { oauth2, oauthConnector, pkce } from "arsto/oauth"

const client = oauth2({
  clientId: process.env.CLIENT_ID,
  clientSecret: process.env.CLIENT_SECRET,
  authorizationURL: "https://provider.example/oauth/authorize",
  tokenURL: "https://provider.example/oauth/token",
  redirectURI: "https://your.app/callback",
  scopes: ["read", "write"],
})

const { verifier, challenge } = await pkce()
const url = client.authorizationUrl({ state, codeChallenge: challenge })
const token = await client.exchangeCode(code, { codeVerifier: verifier })

const notion = oauthConnector({
  name: "notion",
  baseURL: "https://api.notion.com/v1",
  oauth: { clientId, clientSecret, authorizationURL, tokenURL },
  credential: "notion_token",
})
```

For MCP servers, use `mcpTools({ url, headers })` or a session's `mcp` URL/headers from Composio. The catalog endpoint exposes apps and MCP servers with logos, auth modes and categories. It merges the public MCP registry (2,200+ latest servers) with curated apps, and uses Composio when a key is present:

```bash
curl http://localhost:8787/v1/connectors
```

The framework never pays for connectors or credentials. Builders bring their own keys, OAuth apps and tokens.

## Skills

```ts
import { skill } from "arsto/skills"

const release = skill({ name: "release", instructions: "Run tests before deploying.", tools: [runTests] })
new Agent({ model, skills: [release] })
```

## Cloudflare Workers

```bash
npx arsto deploy          # build + wrangler deploy
npx arsto deploy --dry-run
```

Or use `createWorker`/`AgentSession` from `arsto/cloudflare`. Bindings: `AI` for Workers AI, `AGENT_SESSIONS` Durable Object for sessions. `wrangler.toml` is generated by `npx arsto init --cloudflare`.

## Self-hosting

```bash
npx arsto serve ./agents.js --port 8787 --host 0.0.0.0
```

`agents.js` exports `agents` and/or `workflows`. Optional `ARSTO_TOKEN` enables bearer auth.

## MCP server for coding agents

Add Arsto to an MCP client:

```json
{
  "mcpServers": {
    "arsto": {
      "command": "npx",
      "args": ["-y", "arsto", "mcp"]
    }
  }
}
```

Tools: `arsto_manifest`, `arsto_skill`, `arsto_list_templates`, `arsto_scaffold`, `arsto_validate`, `arsto_run`.
Use `arsto_run` to test an agent spec before writing files.

## Rules

- Read `npx arsto describe` before guessing APIs.
- Do not claim Arsto has a hosted service or built-in model.
- Do not hardcode secrets.
- Always set guards (`maxSteps`, timeout) for autonomous agents.
- Use `mock` providers in tests.
- Prefer `StateGraph` for loops/approval, `Workflow` for deterministic pipelines, `Team` for multi-agent roles.
