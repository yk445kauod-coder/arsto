import { describe, expect, it, vi } from "vitest"
import { MemoryCredentials, connectorTools } from "../src/integrations.js"
import { oauth2, oauthConnector, pkce } from "../src/oauth.js"
import { executeTool } from "../src/tool.js"

describe("OAuth 2.0", () => {
  it("builds authorization URLs with PKCE and exchanges codes", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", token_type: "Bearer" }), {
          headers: { "content-type": "application/json" },
        }),
    )
    const client = oauth2({
      clientId: "client",
      clientSecret: "secret",
      authorizationURL: "https://auth.test/authorize",
      tokenURL: "https://auth.test/token",
      redirectURI: "https://app.test/callback",
      scopes: ["read", "write"],
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    const pair = await pkce()
    const url = new URL(client.authorizationUrl({ state: "s1", codeChallenge: pair.challenge }))
    expect(url.searchParams.get("client_id")).toBe("client")
    expect(url.searchParams.get("scope")).toBe("read write")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    const token = await client.exchangeCode("code", { codeVerifier: pair.verifier })
    expect(token.access_token).toBe("at")
    expect(fetch).toHaveBeenCalledWith("https://auth.test/token", expect.objectContaining({ method: "POST" }))
  })

  it("calls an API with a stored OAuth token", async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } }),
    )
    const connector = oauthConnector({
      name: "notion",
      baseURL: "https://api.notion.test",
      oauth: { clientId: "c", authorizationURL: "https://auth.test", tokenURL: "https://token.test" },
      credential: "notion_token",
    })
    const tools = connectorTools(connector, {
      credentials: new MemoryCredentials({ notion_token: "secret" }),
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    const result = await executeTool(
      tools.find((tool) => tool.name === "notion_request")!,
      { path: "/pages" },
    )
    expect(JSON.parse(result.observation)).toMatchObject({ status: 200, ok: true })
    expect(fetch).toHaveBeenCalledWith(
      "https://api.notion.test/pages",
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer secret" }) }),
    )
  })

  it("falls back to node:crypto when global crypto is missing", async () => {
    vi.stubGlobal("crypto", undefined)
    try {
      const pair = await pkce()
      expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(pair.method).toBe("S256")
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
