#!/usr/bin/env node
import { access, mkdir, writeFile } from "node:fs/promises"
import { spawn } from "node:child_process"
import { basename } from "node:path"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createInterface } from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"
import type { Agent } from "../agent.js"
import type { Message } from "../types.js"
import { describeArsto } from "../manifest.js"
import { wranglerToml } from "../cloudflare/wrangler.js"

const STARTER = `import { Agent, providers } from "arsto"
import { pathToFileURL } from "node:url"

const agent = new Agent({
  name: "helper",
  instructions: "You are a helpful assistant. Be concise.",
  model: providers.openaiCompatible({
    baseURL: process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
    apiKey: process.env.ARSTO_API_KEY ?? "local",
    model: process.env.ARSTO_MODEL ?? "llama3.1",
  }),
})

export default agent

// Run directly with: node agent.js
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await agent.run("Say hello in one sentence.")
  console.log(result.output)
}
`

export async function scaffold(directory = "."): Promise<string> {
  const target = resolve(directory)
  await mkdir(target, { recursive: true })
  const file = join(target, "agent.js")
  try {
    await access(file)
    throw new Error(`${file} already exists; refusing to overwrite it`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  await writeFile(file, STARTER, "utf8")
  return file
}

export function findAgent(module: Record<string, unknown>): Agent {
  const candidates = [module.default, module.agent, ...Object.values(module)]
  for (const value of candidates) {
    if (value && typeof value === "object" && typeof (value as { run?: unknown }).run === "function")
      return value as Agent
  }
  throw new Error("could not find an Agent export. Export it as default or as `agent`.")
}

export async function chat(file: string): Promise<void> {
  const resolved = resolve(file)
  const module = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>
  const agent = findAgent(module)
  const readline = createInterface({ input, output })
  const history: Message[] = []
  console.log(`Arsto chat · ${agent.name} · type exit to quit, clear to reset`)
  try {
    for (;;) {
      const line = await readline.question("you> ")
      const text = line.trim()
      if (!text) continue
      if (text === "exit" || text === "quit") break
      if (text === "clear" || text === "reset") {
        history.length = 0
        console.log("history cleared")
        continue
      }
      if (text === "help") {
        console.log("Commands: exit, clear, help")
        continue
      }
      history.push({ role: "user", content: text })
      const result = await agent.run(history)
      if (result.output) console.log(`\n${result.output}\n`)
      if (result.status !== "done") console.error(`[${result.status}] ${result.error ?? ""}`)
      if (result.status === "done") history.push({ role: "assistant", content: String(result.output) })
    }
  } finally {
    readline.close()
  }
}

export function usage(): string {
  return `Arsto

Usage:
  arsto init [directory]     Scaffold a starter agent.js
  arsto init --cloudflare    Scaffold a Cloudflare Worker
  arsto tui <agent.js>       Open the full-screen terminal UI
  arsto chat <agent.js>      Chat with an exported Agent (plain REPL)
  arsto serve <module.js>    Start the self-hosted HTTP runtime + GUI
  arsto mcp                  Start the MCP server for coding agents
  arsto describe             Print the machine-readable manifest
  arsto deploy [--dry-run]   Build and deploy with Wrangler
  arsto --help               Show this help

For 'serve', export agents and/or workflows objects.`
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const [command, ...rest] = argv
  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(usage())
    return
  }
  if (command === "init") {
    const file = await scaffold(rest[0])
    console.log(`created ${file}\nnext: npx arsto chat ${file}`)
    return
  }
  if (command === "tui") {
    if (!rest[0]) throw new Error("usage: arsto tui <agent.js>")
    await tui(rest[0])
    return
  }
  if (command === "chat") {
    if (!rest[0]) throw new Error("usage: arsto chat <agent.js>")
    await chat(rest[0])
    return
  }
  if (command === "mcp") {
    const { runMcpServer } = await import("../mcpServer.js")
    await runMcpServer()
    return
  }
  if (command === "describe") {
    console.log(JSON.stringify(describeArsto(), null, 2))
    return
  }
  if (command === "deploy") {
    await deploy(rest)
    return
  }
  if (command === "serve") {
    if (!rest[0]) throw new Error("usage: arsto serve <module.js> [--port 8787]")
    await serve(rest[0], rest.slice(1))
    return
  }
  throw new Error(`unknown command: ${command}\n\n${usage()}`)
}

export async function serve(file: string, args: string[] = []): Promise<void> {
  const resolved = resolve(file)
  const module = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>
  const agents = (module.agents ?? {}) as Record<string, Agent>
  const workflows = (module.workflows ?? {}) as Record<string, never>
  if (module.default && typeof module.default === "object" && "run" in module.default)
    agents.default ??= module.default as Agent
  if (!Object.keys(agents).length && !Object.keys(workflows).length)
    throw new Error("serve module must export `agents` and/or `workflows`")
  let port = Number(process.env.PORT ?? 8787)
  let hostname = process.env.HOST ?? "127.0.0.1"
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--port") port = Number(args[++index])
    else if (args[index] === "--host") hostname = String(args[++index])
  }
  const { createServer } = await import("../server/index.js")
  const running = await createServer({ agents, workflows: workflows as never, port, hostname })
  console.log(`Arsto listening on ${running.url}`)
}

export async function tui(file: string): Promise<void> {
  const resolved = resolve(file)
  const module = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>
  const agent = findAgent(module)
  const { runTui } = await import("../tui.js")
  await runTui(agent)
}

const WORKER_STARTER = `import { Agent, providers, workspaceTools } from "arsto"
import { MemoryWorkspace } from "arsto/workspace"

export { AgentSession } from "arsto/cloudflare"

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/health") return Response.json({ ok: true })
    if (request.method !== "POST") return new Response("POST /run", { status: 405 })
    const { input } = await request.json()
    const agent = new Agent({
      name: "edge",
      instructions: "You are an agent running on Cloudflare Workers.",
      model: providers.workersAI({ binding: env.AI }),
      tools: workspaceTools(new MemoryWorkspace()),
    })
    return Response.json(await agent.run(input))
  },
}
`

export async function scaffoldCloudflare(directory = "."): Promise<string[]> {
  const target = resolve(directory)
  await mkdir(join(target, "src"), { recursive: true })
  const worker = join(target, "src", "index.ts")
  try {
    await access(worker)
    throw new Error(`${worker} already exists; refusing to overwrite it`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  await writeFile(worker, WORKER_STARTER, "utf8")
  const config = join(target, "wrangler.toml")
  try {
    await access(config)
    throw new Error(`${config} already exists; refusing to overwrite it`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  await writeFile(
    config,
    wranglerToml({ name: basename(target) || "arsto-agent", main: "src/index.ts", durableObjects: false }),
    "utf8",
  )
  return [worker, config]
}

export async function deploy(args: string[] = []): Promise<void> {
  const npx = process.platform === "win32" ? "npx.cmd" : "npx"
  await new Promise<void>((resolveDeploy, reject) => {
    const child = spawn(npx, ["wrangler", "deploy", ...args], { stdio: "inherit", cwd: process.cwd() })
    child.on("error", reject)
    child.on("exit", (code) =>
      code === 0 ? resolveDeploy() : reject(new Error(`wrangler deploy exited with ${code}`)),
    )
  })
}
