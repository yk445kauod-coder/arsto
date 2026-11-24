import { createInterface } from "node:readline"
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Agent } from "./agent.js"
import { describeArsto } from "./manifest.js"
import { gateway } from "./providers/gateway.js"
import { mock } from "./providers/mock.js"
import { openaiCompatible } from "./providers/openaiCompatible.js"
import { calculator } from "./tools/calculator.js"
import { datetime } from "./tools/datetime.js"
import { httpFetch } from "./tools/httpFetch.js"
import type { ToolDefinition } from "./tool.js"
import { wranglerToml } from "./cloudflare/wrangler.js"

export interface McpServerOptions {
  cwd?: string
}

export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, any>
}

export const MCP_SERVER_INFO = { name: "arsto", version: "0.1.0" }

const TOOL_SCHEMAS = [
  {
    name: "arsto_manifest",
    description:
      "Return Arsto's machine-readable manifest: entrypoints, providers, tools, templates, MCP command and CLI.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "arsto_skill",
    description: "Return the full SKILL.md guide for building agents with Arsto.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "arsto_list_templates",
    description: "List starter templates and their files.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "arsto_scaffold",
    description: "Copy a starter template into a directory. Templates: basic-agent, research-team, cloudflare-worker.",
    inputSchema: {
      type: "object",
      properties: {
        template: { type: "string" },
        targetDir: { type: "string" },
        overwrite: { type: "boolean" },
      },
      required: ["template", "targetDir"],
    },
  },
  {
    name: "arsto_validate",
    description: "Validate an Arsto agent spec before writing code.",
    inputSchema: {
      type: "object",
      properties: { spec: { type: "object" } },
      required: ["spec"],
    },
  },
  {
    name: "arsto_run",
    description:
      "Run an inline agent spec with built-in tools. Use provider mock for a deterministic smoke test, or openai/gateway for real inference.",
    inputSchema: {
      type: "object",
      properties: {
        instructions: { type: "string" },
        input: { type: "string" },
        provider: { type: "string", enum: ["mock", "openai", "gateway"] },
        model: { type: "string" },
        baseURL: { type: "string" },
        apiKeyEnv: { type: "string" },
        endpoint: { type: "string" },
        tools: { type: "array", items: { type: "string" } },
        allowlist: { type: "array", items: { type: "string" } },
        maxSteps: { type: "number" },
        mock: { type: "string" },
      },
      required: ["input"],
    },
  },
  {
    name: "arsto_cloudflare_config",
    description: "Generate a wrangler.toml for an Arsto Worker with AI and Durable Object bindings.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" }, main: { type: "string" } },
    },
  },
]

const RESOURCES = [
  {
    uri: "arsto://manifest",
    name: "manifest",
    mimeType: "application/json",
    description: "Arsto capabilities manifest",
  },
  { uri: "arsto://skill", name: "skill", mimeType: "text/markdown", description: "SKILL.md for coding agents" },
  { uri: "arsto://templates", name: "templates", mimeType: "application/json", description: "Starter templates" },
]

export async function handleMcpMessage(
  message: JsonRpcRequest,
  options: McpServerOptions = {},
): Promise<object | null> {
  const cwd = options.cwd ?? process.cwd()
  const id = message.id ?? null
  if (!message.method) return error(id, -32600, "missing method")
  if (message.method.startsWith("notifications/")) return null

  switch (message.method) {
    case "initialize":
      return result(id, {
        protocolVersion: message.params?.protocolVersion ?? "2024-11-05",
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
      })
    case "ping":
      return result(id, {})
    case "tools/list":
      return result(id, { tools: TOOL_SCHEMAS })
    case "tools/call":
      return callTool(message.params?.name, message.params?.arguments ?? {}, cwd, id)
    case "resources/list":
      return result(id, { resources: RESOURCES })
    case "resources/read":
      return readResource(String(message.params?.uri ?? ""), id)
    case "prompts/list":
      return result(id, { prompts: [] })
    default:
      return error(id, -32601, `method not found: ${message.method}`)
  }
}

async function callTool(name: string, args: Record<string, any>, cwd: string, id: string | number | null) {
  try {
    let value: unknown
    if (name === "arsto_manifest") value = describeArsto()
    else if (name === "arsto_skill") value = await readPackageFile("SKILL.md")
    else if (name === "arsto_list_templates") value = await listTemplates()
    else if (name === "arsto_scaffold")
      value = await scaffold(String(args.template), String(args.targetDir), cwd, Boolean(args.overwrite))
    else if (name === "arsto_validate") value = validateSpec(args.spec)
    else if (name === "arsto_run") value = await runAgentSpec(args)
    else if (name === "arsto_cloudflare_config") value = wranglerToml({ name: args.name, main: args.main })
    else return error(id, -32602, `unknown tool: ${name}`)
    return result(id, {
      content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
    })
  } catch (error) {
    return result(id, {
      content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
      isError: true,
    })
  }
}

async function readResource(uri: string, id: string | number | null) {
  if (uri === "arsto://manifest")
    return result(id, {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(describeArsto(), null, 2) }],
    })
  if (uri === "arsto://skill")
    return result(id, { contents: [{ uri, mimeType: "text/markdown", text: await readPackageFile("SKILL.md") }] })
  if (uri === "arsto://templates")
    return result(id, {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(await listTemplates(), null, 2) }],
    })
  const match = /^arsto:\/\/templates\/([^/]+)\/(.+)$/.exec(uri)
  if (match) {
    const text = await readTemplateFile(match[1]!, match[2]!)
    return result(id, { contents: [{ uri, mimeType: "text/plain", text }] })
  }
  return error(id, -32602, `unknown resource: ${uri}`)
}

export async function runMcpServer(
  options: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; cwd?: string } = {},
) {
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const readline = createInterface({ input, crlfDelay: Infinity })
  for await (const line of readline) {
    if (!line.trim()) continue
    let message: JsonRpcRequest
    try {
      message = JSON.parse(line)
    } catch {
      output.write(`${JSON.stringify(error(null, -32700, "parse error"))}\n`)
      continue
    }
    const response = await handleMcpMessage(message, { cwd: options.cwd })
    if (response) output.write(`${JSON.stringify(response)}\n`)
  }
}

function result(id: string | number | null, value: unknown) {
  return { jsonrpc: "2.0", id, result: value }
}

function error(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function validateSpec(spec: unknown) {
  const errors: string[] = []
  const value = (spec ?? {}) as Record<string, unknown>
  if (typeof value.instructions !== "string" || !value.instructions.trim())
    errors.push("instructions must be a non-empty string")
  if (value.input !== undefined && typeof value.input !== "string") errors.push("input must be a string")
  if (value.provider !== undefined && !["mock", "openai", "gateway"].includes(String(value.provider)))
    errors.push("provider must be mock, openai or gateway")
  if (value.tools !== undefined && !Array.isArray(value.tools)) errors.push("tools must be an array")
  if (
    value.maxSteps !== undefined &&
    (typeof value.maxSteps !== "number" || value.maxSteps < 1 || value.maxSteps > 100)
  )
    errors.push("maxSteps must be between 1 and 100")
  return { ok: errors.length === 0, errors }
}

async function runAgentSpec(args: Record<string, any>) {
  if (!args.input) throw new Error("input is required")
  const providerName = args.provider ?? "mock"
  const provider =
    providerName === "mock"
      ? mock([{ text: String(args.mock ?? "mock run: ok") }])
      : providerName === "openai"
        ? openaiCompatible({
            baseURL: args.baseURL ?? process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
            apiKey: args.apiKey ?? (args.apiKeyEnv ? process.env[String(args.apiKeyEnv)] : undefined),
            model: args.model ?? process.env.ARSTO_MODEL ?? "llama3.1",
          })
        : providerName === "gateway"
          ? gateway({ endpoint: String(args.endpoint ?? process.env.ARSTO_GATEWAY_URL ?? "") })
          : (() => {
              throw new Error(`unsupported provider: ${providerName}`)
            })()
  const tools = selectTools(args)
  const agent = new Agent({
    name: "arsto-mcp-run",
    instructions: String(args.instructions ?? "You are a concise assistant."),
    model: provider,
    tools,
    maxSteps: Math.min(100, Math.max(1, Number(args.maxSteps ?? 8))),
    timeoutMs: 120_000,
  })
  const result = await agent.run(String(args.input))
  return {
    output: result.output,
    status: result.status,
    steps: result.steps,
    toolCalls: result.toolCalls,
    usage: result.usage,
    ...(result.error ? { error: result.error } : {}),
  }
}

function selectTools(args: Record<string, any>): ToolDefinition[] {
  const names = Array.isArray(args.tools) ? args.tools.map(String) : ["calculator", "datetime"]
  return names.map((name) => {
    if (name === "calculator") return calculator()
    if (name === "datetime") return datetime()
    if (name === "http_fetch") {
      const allowlist = Array.isArray(args.allowlist) ? args.allowlist.map(String) : undefined
      if (!allowlist?.length) throw new Error("http_fetch requires an allowlist")
      return httpFetch({ allowlist })
    }
    throw new Error(`unknown tool: ${name}`)
  })
}

async function scaffold(template: string, targetDir: string, cwd: string, overwrite: boolean) {
  const files = await templateFiles(template)
  const target = resolve(cwd, targetDir)
  const written: string[] = []
  for (const file of files) {
    const destination = join(target, file.path)
    if (!overwrite) {
      try {
        await access(destination)
        throw new Error(`${destination} already exists; pass overwrite=true to replace it`)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
    }
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, file.content)
    written.push(file.path)
  }
  return { template, target: relative(cwd, target), files: written }
}

async function listTemplates() {
  const root = packageRoot("templates")
  const entries = await readdir(root, { withFileTypes: true })
  const templates = []
  for (const entry of entries) {
    if (entry.isDirectory())
      templates.push({ name: entry.name, files: (await templateFiles(entry.name)).map((file) => file.path) })
  }
  return templates
}

async function templateFiles(template: string) {
  if (!/^[a-z0-9_-]+$/i.test(template)) throw new Error(`invalid template: ${template}`)
  const root = packageRoot(join("templates", template))
  const files: { path: string; content: string }[] = []
  const walk = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) await walk(absolute)
      else if (entry.isFile())
        files.push({ path: relative(root, absolute).replaceAll("\\", "/"), content: await readFile(absolute, "utf8") })
    }
  }
  await walk(root)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

async function readTemplateFile(template: string, file: string) {
  const root = packageRoot(join("templates", template))
  const target = resolve(root, file)
  if (target !== root && !target.startsWith(`${root}/`)) throw new Error("template path escapes")
  return readFile(target, "utf8")
}

async function readPackageFile(file: string) {
  return readFile(packageRoot(file), "utf8")
}

function packageRoot(path = "") {
  // Works from both src/ during tests and dist/ after build.
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", path)
}
