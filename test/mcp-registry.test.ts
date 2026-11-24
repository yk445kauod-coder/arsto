import { describe, expect, it, vi } from "vitest"
import { mcpRegistry } from "../src/catalog.js"

const page = (servers: Record<string, unknown>[], nextCursor?: string) => ({
  servers,
  metadata: nextCursor ? { nextCursor } : {},
})

describe("MCP registry", () => {
  it("loads latest servers, follows cursors and deduplicates names", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes("cursor=c2")) {
        return new Response(
          JSON.stringify(
            page([
              {
                server: {
                  name: "acme/weather",
                  title: "Weather",
                  description: "Forecasts",
                  remotes: [{ url: "https://weather.test/mcp" }],
                },
              },
            ]),
          ),
        )
      }
      return new Response(
        JSON.stringify(
          page(
            [
              {
                server: {
                  name: "acme/search",
                  title: "Search",
                  description: "Web search",
                  remotes: [{ url: "https://search.test/mcp" }],
                  icons: [{ src: "https://search.test/icon.png" }],
                },
              },
              {
                server: { name: "acme/search", title: "Search duplicate", remotes: [{ url: "https://old.test/mcp" }] },
              },
              { server: { name: "acme/no-remote", title: "No remote" } },
            ],
            "c2",
          ),
        ),
      )
    })
    const result = await mcpRegistry({ max: 10, fetch: fetchMock as unknown as typeof globalThis.fetch })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.apps.map((app) => app.name)).toEqual(["Search", "Weather"])
    expect(result.apps[0]).toMatchObject({
      id: "mcp:acme/search",
      url: "https://search.test/mcp",
      logo: "https://search.test/icon.png",
      provider: "mcp",
      connect: "url",
    })
    expect(result.total).toBe(2)
  })
})
