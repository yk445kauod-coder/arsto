export type CatalogProvider = "builtin" | "composio" | "mcp"

export interface CatalogApp {
  id: string
  name: string
  description: string
  category: string
  auth: string[]
  logo: string
  provider: CatalogProvider
  connect?: "oauth" | "token" | "api-key" | "url"
  /** Remote URL for MCP servers and URL-connected apps. */
  url?: string
}

const favicon = (domain: string) => `https://www.google.com/s2/favicons?domain=${domain}&sz=128`
const glyph = (text: string, color = "#c8f464") =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b0e0d"/><text x="32" y="42" text-anchor="middle" font-size="30" fill="${color}">${text}</text></svg>`)}`

export const BUILTIN_CONNECTORS: CatalogApp[] = [
  {
    id: "composio",
    name: "Composio",
    description: "Managed OAuth and tool execution across thousands of apps through one session.",
    category: "App layer",
    auth: ["oauth", "api-key"],
    logo: favicon("composio.dev"),
    provider: "composio",
    connect: "api-key",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Issues, pull requests, repos and comments.",
    category: "Developer",
    auth: ["token", "oauth"],
    logo: favicon("github.com"),
    provider: "builtin",
    connect: "token",
  },
  {
    id: "slack",
    name: "Slack",
    description: "Post messages and browse channels.",
    category: "Communication",
    auth: ["token", "oauth"],
    logo: favicon("slack.com"),
    provider: "builtin",
    connect: "token",
  },
  {
    id: "http",
    name: "HTTP",
    description: "Any REST endpoint with optional bearer credentials.",
    category: "Universal",
    auth: ["token", "url"],
    logo: glyph("H"),
    provider: "builtin",
    connect: "url",
  },
  {
    id: "webhook",
    name: "Webhooks",
    description: "POST JSON to any webhook URL.",
    category: "Universal",
    auth: ["url"],
    logo: glyph("W", "#ffb45f"),
    provider: "builtin",
    connect: "url",
  },
]

const app = (
  id: string,
  name: string,
  domain: string,
  category: string,
  description: string,
  auth: string[] = ["oauth"],
  connect: CatalogApp["connect"] = "oauth",
): CatalogApp => ({
  id,
  name,
  description,
  category,
  auth,
  logo: favicon(domain),
  provider: "composio",
  connect,
})

export const POPULAR_APPS: CatalogApp[] = [
  app("gmail", "Gmail", "mail.google.com", "Communication", "Send, search and organize email."),
  app("googlecalendar", "Google Calendar", "calendar.google.com", "Productivity", "Create events and find free time."),
  app("googledrive", "Google Drive", "drive.google.com", "Storage", "Read, create and share files."),
  app("googlesheets", "Google Sheets", "sheets.google.com", "Data", "Read and write spreadsheet rows."),
  app("googledocs", "Google Docs", "docs.google.com", "Productivity", "Create and edit documents."),
  app("notion", "Notion", "notion.so", "Productivity", "Pages, databases and workspace search."),
  app("linear", "Linear", "linear.app", "Developer", "Issues, projects and cycles."),
  app("jira", "Jira", "atlassian.com", "Developer", "Issues, sprints and transitions."),
  app("confluence", "Confluence", "atlassian.com", "Productivity", "Pages and spaces."),
  app("trello", "Trello", "trello.com", "Productivity", "Boards, lists and cards."),
  app("asana", "Asana", "asana.com", "Productivity", "Projects and tasks."),
  app("airtable", "Airtable", "airtable.com", "Data", "Records, bases and views."),
  app("coda", "Coda", "coda.io", "Productivity", "Docs, tables and automations."),
  app("monday", "monday.com", "monday.com", "Productivity", "Boards and work items."),
  app("clickup", "ClickUp", "clickup.com", "Productivity", "Tasks, docs and goals."),
  app("discord", "Discord", "discord.com", "Communication", "Servers, channels and messages."),
  app("telegram", "Telegram", "telegram.org", "Communication", "Send messages and manage chats."),
  app("whatsapp", "WhatsApp", "whatsapp.com", "Communication", "Business messages and templates."),
  app("microsoftteams", "Microsoft Teams", "teams.microsoft.com", "Communication", "Chats, channels and meetings."),
  app("outlook", "Outlook", "outlook.com", "Communication", "Mail and calendar."),
  app("zoom", "Zoom", "zoom.us", "Communication", "Meetings and recordings."),
  app("twitter", "X", "x.com", "Social", "Posts, search and engagement."),
  app("linkedin", "LinkedIn", "linkedin.com", "Social", "Profiles, posts and messages."),
  app("reddit", "Reddit", "reddit.com", "Social", "Posts, comments and subreddits."),
  app("instagram", "Instagram", "instagram.com", "Social", "Media and insights."),
  app("facebook", "Facebook", "facebook.com", "Social", "Pages and publishing."),
  app("youtube", "YouTube", "youtube.com", "Media", "Videos, playlists and analytics."),
  app("spotify", "Spotify", "spotify.com", "Media", "Playlists and playback."),
  app("figma", "Figma", "figma.com", "Design", "Files, comments and components."),
  app("canva", "Canva", "canva.com", "Design", "Designs and assets."),
  app("stripe", "Stripe", "stripe.com", "Finance", "Customers, invoices and payments."),
  app("paypal", "PayPal", "paypal.com", "Finance", "Payments and transactions."),
  app("shopify", "Shopify", "shopify.com", "Commerce", "Orders, products and customers."),
  app("woocommerce", "WooCommerce", "woocommerce.com", "Commerce", "Products and orders."),
  app("hubspot", "HubSpot", "hubspot.com", "CRM", "Contacts, deals and tickets."),
  app("salesforce", "Salesforce", "salesforce.com", "CRM", "Leads, opportunities and records."),
  app("pipedrive", "Pipedrive", "pipedrive.com", "CRM", "Deals and pipelines."),
  app("zendesk", "Zendesk", "zendesk.com", "Support", "Tickets and help center."),
  app("intercom", "Intercom", "intercom.com", "Support", "Conversations and contacts."),
  app("freshdesk", "Freshdesk", "freshdesk.com", "Support", "Tickets and agents."),
  app("mailchimp", "Mailchimp", "mailchimp.com", "Marketing", "Audiences and campaigns."),
  app("sendgrid", "SendGrid", "sendgrid.com", "Marketing", "Transactional email."),
  app("twilio", "Twilio", "twilio.com", "Communication", "SMS, voice and messaging."),
  app("dropbox", "Dropbox", "dropbox.com", "Storage", "Files and shared links."),
  app("box", "Box", "box.com", "Storage", "Files, folders and collaboration."),
  app("onedrive", "OneDrive", "onedrive.live.com", "Storage", "Files and folders."),
  app("supabase", "Supabase", "supabase.com", "Developer", "Postgres, auth and storage.", ["api-key"], "api-key"),
  app("vercel", "Vercel", "vercel.com", "Developer", "Projects and deployments.", ["token"], "token"),
  app("cloudflare", "Cloudflare", "cloudflare.com", "Developer", "Workers, DNS, R2 and D1.", ["token"], "token"),
  app("sentry", "Sentry", "sentry.io", "Developer", "Issues, events and releases.", ["token"], "token"),
  app("datadog", "Datadog", "datadoghq.com", "Developer", "Metrics, logs and monitors.", ["api-key"], "api-key"),
  app("pagerduty", "PagerDuty", "pagerduty.com", "Developer", "Incidents and on-call.", ["token"], "token"),
  app("github", "GitHub", "github.com", "Developer", "Repos, issues, PRs and actions."),
  app("gitlab", "GitLab", "gitlab.com", "Developer", "Projects, MRs and pipelines."),
  app("bitbucket", "Bitbucket", "bitbucket.org", "Developer", "Repos and pull requests."),
  app("postgres", "PostgreSQL", "postgresql.org", "Data", "Query any Postgres database.", ["url"], "url"),
  app("mysql", "MySQL", "mysql.com", "Data", "Query any MySQL database.", ["url"], "url"),
  app("mongodb", "MongoDB", "mongodb.com", "Data", "Documents and collections.", ["url"], "url"),
  app("redis", "Redis", "redis.io", "Data", "Keys, streams and queues.", ["url"], "url"),
  app("snowflake", "Snowflake", "snowflake.com", "Data", "Warehouse queries."),
  app("bigquery", "BigQuery", "cloud.google.com", "Data", "Warehouse queries."),
  app("openai", "OpenAI", "openai.com", "AI", "Models, assistants and files.", ["api-key"], "api-key"),
  app("anthropic", "Anthropic", "anthropic.com", "AI", "Claude models.", ["api-key"], "api-key"),
  app("huggingface", "Hugging Face", "huggingface.co", "AI", "Models and datasets.", ["token"], "token"),
  app("replicate", "Replicate", "replicate.com", "AI", "Run hosted models.", ["token"], "token"),
  app("elevenlabs", "ElevenLabs", "elevenlabs.io", "AI", "Voice synthesis.", ["api-key"], "api-key"),
]

export const MCP_SERVERS: CatalogApp[] = [
  {
    id: "mcp-github",
    name: "GitHub MCP",
    description: "Official GitHub MCP server.",
    category: "MCP",
    auth: ["token"],
    logo: favicon("github.com"),
    provider: "mcp",
    connect: "token",
  },
  {
    id: "mcp-slack",
    name: "Slack MCP",
    description: "Slack tools over MCP.",
    category: "MCP",
    auth: ["token"],
    logo: favicon("slack.com"),
    provider: "mcp",
    connect: "token",
  },
  {
    id: "mcp-notion",
    name: "Notion MCP",
    description: "Notion pages and databases.",
    category: "MCP",
    auth: ["oauth"],
    logo: favicon("notion.so"),
    provider: "mcp",
    connect: "oauth",
  },
  {
    id: "mcp-linear",
    name: "Linear MCP",
    description: "Linear issues and projects.",
    category: "MCP",
    auth: ["oauth"],
    logo: favicon("linear.app"),
    provider: "mcp",
    connect: "oauth",
  },
  {
    id: "mcp-postgres",
    name: "Postgres MCP",
    description: "Read-only SQL over MCP.",
    category: "MCP",
    auth: ["url"],
    logo: favicon("postgresql.org"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-filesystem",
    name: "Filesystem MCP",
    description: "Sandboxed local files.",
    category: "MCP",
    auth: ["url"],
    logo: glyph("F"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-puppeteer",
    name: "Puppeteer MCP",
    description: "Browser automation.",
    category: "MCP",
    auth: ["url"],
    logo: favicon("pptr.dev"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-playwright",
    name: "Playwright MCP",
    description: "Reliable browser automation.",
    category: "MCP",
    auth: ["url"],
    logo: favicon("playwright.dev"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-fetch",
    name: "Fetch MCP",
    description: "Fetch and convert web pages.",
    category: "MCP",
    auth: ["url"],
    logo: glyph("F"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-memory",
    name: "Memory MCP",
    description: "Knowledge graph memory.",
    category: "MCP",
    auth: ["url"],
    logo: glyph("M", "#8ecbff"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-sequential",
    name: "Sequential Thinking",
    description: "Structured reasoning.",
    category: "MCP",
    auth: ["url"],
    logo: glyph("S"),
    provider: "mcp",
    connect: "url",
  },
  {
    id: "mcp-sentry",
    name: "Sentry MCP",
    description: "Errors and traces.",
    category: "MCP",
    auth: ["token"],
    logo: favicon("sentry.io"),
    provider: "mcp",
    connect: "token",
  },
  {
    id: "mcp-cloudflare",
    name: "Cloudflare MCP",
    description: "Workers, R2, D1 and docs.",
    category: "MCP",
    auth: ["token"],
    logo: favicon("cloudflare.com"),
    provider: "mcp",
    connect: "token",
  },
  {
    id: "mcp-stripe",
    name: "Stripe MCP",
    description: "Payments and billing.",
    category: "MCP",
    auth: ["api-key"],
    logo: favicon("stripe.com"),
    provider: "mcp",
    connect: "api-key",
  },
  {
    id: "mcp-supabase",
    name: "Supabase MCP",
    description: "Postgres, auth and storage.",
    category: "MCP",
    auth: ["token"],
    logo: favicon("supabase.com"),
    provider: "mcp",
    connect: "token",
  },
  {
    id: "mcp-context7",
    name: "Context7",
    description: "Up-to-date library docs.",
    category: "MCP",
    auth: ["url"],
    logo: favicon("context7.com"),
    provider: "mcp",
    connect: "url",
  },
]

export function fallbackCatalog() {
  return {
    apps: [...BUILTIN_CONNECTORS, ...POPULAR_APPS],
    mcp: MCP_SERVERS,
    source: "curated" as const,
    total: BUILTIN_CONNECTORS.length + POPULAR_APPS.length + MCP_SERVERS.length,
  }
}

export function mapComposioToolkit(raw: Record<string, any>): CatalogApp {
  const meta = (raw.meta ?? {}) as Record<string, any>
  const auth = raw.auth_schemes ?? meta.auth_schemes ?? raw.auth_schemes_list
  return {
    id: String(raw.slug ?? raw.name ?? "app"),
    name: String(raw.name ?? meta.name ?? raw.slug ?? "App"),
    description: String(meta.description ?? raw.description ?? "Connect this app to your agent."),
    category: String(meta.categories?.[0]?.name ?? meta.category ?? "App"),
    auth: Array.isArray(auth)
      ? auth.map((item: any) => String(item?.mode ?? item?.name ?? item)).slice(0, 3)
      : ["oauth"],
    logo: String(meta.logo ?? raw.logo ?? meta.logo_url ?? favicon("composio.dev")),
    provider: "composio",
    connect: "oauth",
  }
}

export const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers"

export interface McpRegistryOptions {
  max?: number
  url?: string
  fetch?: typeof fetch
}

export interface McpRegistryCatalog {
  apps: CatalogApp[]
  total: number
}

/** Load latest MCP servers from the public MCP registry. Deduplicates by name. */
export async function mcpRegistry(options: McpRegistryOptions = {}): Promise<McpRegistryCatalog> {
  const max = options.max ?? 2200
  const fetchImpl = options.fetch ?? globalThis.fetch
  const base = options.url ?? MCP_REGISTRY_URL
  const apps: CatalogApp[] = []
  const seen = new Set<string>()
  let cursor = ""
  while (apps.length < max) {
    const url = new URL(base)
    url.searchParams.set("limit", "100")
    url.searchParams.set("version", "latest")
    if (cursor) url.searchParams.set("cursor", cursor)
    const response = await fetchImpl(url.toString(), {
      headers: { accept: "application/json", "user-agent": "arsto/0.1" },
    })
    if (!response.ok) throw new Error(`MCP registry returned ${response.status}`)
    const page = (await response.json()) as { servers?: Record<string, any>[]; metadata?: { nextCursor?: string } }
    for (const item of page.servers ?? []) {
      const server = (item.server ?? item) as Record<string, any>
      const name = String(server.title ?? server.name ?? "MCP server")
      const key = String(server.name ?? name)
      if (seen.has(key)) continue
      const remotes = Array.isArray(server.remotes) ? server.remotes : []
      const remote = remotes.find((entry: any) => typeof entry?.url === "string") as
        { url?: string; headers?: unknown } | undefined
      if (!remote?.url) continue
      seen.add(key)
      let domain = "modelcontextprotocol.io"
      try {
        domain = new URL(remote.url).hostname
      } catch {
        // Keep the registry domain.
      }
      const icon = Array.isArray(server.icons) ? server.icons[0]?.src : undefined
      apps.push({
        id: `mcp:${key}`,
        name,
        description: String(server.description ?? "MCP server from the public registry.").slice(0, 220),
        category: "MCP",
        auth: remote.headers ? ["url", "token"] : ["url"],
        logo: String(icon ?? favicon(domain)),
        provider: "mcp",
        connect: "url",
        url: remote.url,
      })
      if (apps.length >= max) break
    }
    cursor = page.metadata?.nextCursor ?? ""
    if (!cursor) break
  }
  return { apps, total: apps.length }
}

let mcpCache: { at: number; value: McpRegistryCatalog } | undefined

/** Cache the registry briefly: it is large and changes slowly. */
export async function cachedMcpRegistry(
  options: McpRegistryOptions & { ttlMs?: number } = {},
): Promise<McpRegistryCatalog> {
  if (mcpCache && Date.now() - mcpCache.at < (options.ttlMs ?? 300_000)) return mcpCache.value
  const value = await mcpRegistry(options)
  mcpCache = { at: Date.now(), value }
  return value
}
