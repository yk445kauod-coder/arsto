import { Agent, providers, workspaceTools } from "arsto"
import { MemoryWorkspace } from "arsto/workspace"

export { AgentSession } from "arsto/cloudflare"

export default {
  async fetch(request: Request, env: { AI: { run(model: string, input: unknown): Promise<unknown> } }) {
    if (new URL(request.url).pathname !== "/run") return new Response("POST /run", { status: 405 })
    const { input } = (await request.json()) as { input: string }
    const agent = new Agent({
      name: "edge",
      instructions: "You are an agent running on Cloudflare Workers.",
      model: providers.workersAI({ binding: env.AI }),
      tools: workspaceTools(new MemoryWorkspace()),
    })
    return Response.json(await agent.run(input))
  },
}
