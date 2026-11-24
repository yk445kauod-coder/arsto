export const ARSTO_MANIFEST = {
  name: "arsto",
  version: "0.1.0",
  description: "Self-hosted TypeScript runtime for building, running and shipping AI agents.",
  license: "MIT",
  runtime: ["node>=18", "browser", "cloudflare-workers"],
  entrypoints: {
    root: "arsto",
    providers: "arsto/providers",
    tools: "arsto/tools",
    memory: "arsto/memory",
    workspace: "arsto/workspace",
    graph: "arsto/graph",
    workflow: "arsto/workflow",
    mcp: "arsto/mcp",
    rag: "arsto/rag",
    integrations: "arsto/integrations",
    skills: "arsto/skills",
    cloudflare: "arsto/cloudflare",
    server: "arsto/server",
  },
  providers: ["openaiCompatible", "workersAI", "gateway", "custom", "mock"],
  builtInTools: ["httpFetch", "calculator", "datetime", "readFile", "writeFile", "webSearch"],
  workspaceTools: ["read_file", "write_file", "edit_file", "list_files", "delete_file", "search_files", "shell"],
  graph: ["StateGraph", "END", "interrupt", "memoryCheckpointer", "storageCheckpointer"],
  workflowNodes: ["node", "transform", "agentNode", "toolNode", "condition", "merge", "wait", "approval"],
  connectors: ["composio", "http", "slack", "github", "webhook"],
  environments: ["variables", "credentials", "connector registry"],
  templates: ["basic-agent", "research-team", "cloudflare-worker"],
  mcpServer: { command: "npx", args: ["-y", "arsto", "mcp"], transport: "stdio" },
  cli: ["init", "tui", "chat", "serve", "describe", "mcp", "deploy"],
  docs: "SKILL.md",
} as const

export function describeArsto() {
  return structuredClone(ARSTO_MANIFEST)
}

export type ArstoManifest = typeof ARSTO_MANIFEST
