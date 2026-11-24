import { describe, expect, it, vi } from "vitest"
import {
  AgentEnvironment,
  ConnectorRegistry,
  MemoryCredentials,
  environment,
  webhookConnector,
} from "../src/integrations.js"
import { executeTool } from "../src/tool.js"

describe("connector registry", () => {
  it("installs connectors and exposes their tools", async () => {
    const fetch = vi.fn(async () => new Response("ok"))
    const registry = new ConnectorRegistry([webhookConnector({ name: "hooks" })])
    expect(registry.catalog()).toMatchObject([{ name: "hooks", actions: ["post"] }])
    const tools = registry.tools(undefined, { fetch: fetch as unknown as typeof globalThis.fetch })
    expect(tools[0]?.name).toBe("hooks_post")
    expect((await executeTool(tools[0]!, { url: "https://hook.test", payload: { a: 1 } })).ok).toBe(true)
  })

  it("bundles variables, credentials and connectors in an environment", () => {
    const env = environment({
      name: "production",
      variables: { API_HOST: "https://api.test" },
      credentials: new MemoryCredentials({ token: "x" }),
      connectors: [webhookConnector()],
    })
    expect(env).toBeInstanceOf(AgentEnvironment)
    expect(env.variable("API_HOST")).toBe("https://api.test")
    expect(env.tools(["webhook"])[0]?.name).toBe("webhook_post")
  })
})
