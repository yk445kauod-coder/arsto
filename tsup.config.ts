import { defineConfig } from "tsup"

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "providers/index": "src/providers/index.ts",
    "tools/index": "src/tools/index.ts",
    "memory/index": "src/memory/index.ts",
    "workspace/index": "src/workspace/index.ts",
    "workflow/index": "src/workflow/index.ts",
    "cloudflare/index": "src/cloudflare/index.ts",
    "cloudflare/worker": "src/cloudflare/worker.ts",
    "graph/index": "src/graph/index.ts",
    mcp: "src/mcp.ts",
    "server/index": "src/server/index.ts",
    rag: "src/rag.ts",
    integrations: "src/integrations.ts",
    skills: "src/skills.ts",
    manifest: "src/manifest.ts",
    mcpServer: "src/mcpServer.ts",
    tui: "src/tui.ts",
    composio: "src/composio.ts",
    oauth: "src/oauth.ts",
    catalog: "src/catalog.ts",
    "cli/index": "src/cli/index.ts",
    "cli/bin": "src/cli/bin.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  splitting: false,
  clean: true,
  sourcemap: true,
  target: "node18",
  outExtension({ format }) {
    return { js: format === "cjs" ? ".cjs" : ".js" }
  },
})
