import { tool, type InputSchema, type ToolDefinition } from "./tool.js"

export interface CredentialStore {
  get(name: string): Promise<string | undefined>
}

export class MemoryCredentials implements CredentialStore {
  private readonly values: Record<string, string>
  constructor(values: Record<string, string> = {}) {
    this.values = { ...values }
  }
  async get(name: string): Promise<string | undefined> {
    return this.values[name]
  }
  set(name: string, value: string): void {
    this.values[name] = value
  }
}

/** Read credentials from environment variables, e.g. ARSTO_SLACK_TOKEN. */
export function envCredentials(prefix = "ARSTO_"): CredentialStore {
  return {
    async get(name) {
      if (typeof process === "undefined") return undefined
      return process.env[`${prefix}${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`]
    },
  }
}

export interface ConnectorContext {
  credentials: CredentialStore
  fetch: typeof fetch
}

export interface ConnectorAction {
  description: string
  input: InputSchema
  run(input: Record<string, any>, context: ConnectorContext): Promise<unknown>
}

export interface Connector {
  name: string
  description?: string
  actions: Record<string, ConnectorAction>
}

export interface ConnectorToolOptions {
  credentials?: CredentialStore
  fetch?: typeof fetch
  prefix?: boolean
}

export function defineConnector(connector: Connector): Connector {
  return connector
}

/** Turn every connector action into a normal Arsto tool. */
export function connectorTools(connector: Connector, options: ConnectorToolOptions = {}): ToolDefinition[] {
  const credentials = options.credentials ?? envCredentials()
  const fetchImpl = options.fetch ?? globalThis.fetch
  return Object.entries(connector.actions).map(([actionName, action]) =>
    tool({
      name: `${connector.name}_${actionName}`,
      description: action.description,
      input: action.input,
      permissions: { action: "integration", resource: `${connector.name}.${actionName}` },
      metadata: { connector: connector.name, action: actionName },
      run: (input: Record<string, any>) => action.run(input, { credentials, fetch: fetchImpl }),
    }),
  )
}

export interface HttpConnectorOptions {
  name?: string
  baseURL: string
  headers?: Record<string, string>
  credential?: string
}

/** Generic HTTP connector. One action, any REST API. */
export function httpConnector(options: HttpConnectorOptions): Connector {
  const baseURL = options.baseURL.replace(/\/+$/, "")
  return defineConnector({
    name: options.name ?? "http",
    description: `HTTP connector for ${baseURL}`,
    actions: {
      request: {
        description: "Make an HTTP request and return status, headers and body.",
        input: { method: "any", path: "string", body: "any", headers: "any" },
        async run(input, context) {
          const token = options.credential ? await context.credentials.get(options.credential) : undefined
          const headers: Record<string, string> = {
            ...options.headers,
            ...(input.headers && typeof input.headers === "object" ? (input.headers as Record<string, string>) : {}),
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          }
          const body =
            input.body === undefined
              ? undefined
              : typeof input.body === "string"
                ? input.body
                : JSON.stringify(input.body)
          if (body && !Object.keys(headers).some((key) => key.toLowerCase() === "content-type"))
            headers["content-type"] = "application/json"
          const response = await context.fetch(`${baseURL}${input.path ?? ""}`, {
            method: String(input.method ?? "GET").toUpperCase(),
            headers,
            ...(body === undefined ? {} : { body }),
          })
          const text = await response.text()
          let parsed: unknown = text
          try {
            parsed = JSON.parse(text)
          } catch {
            // Keep text.
          }
          return { status: response.status, ok: response.ok, body: parsed }
        },
      },
    },
  })
}

export interface SlackOptions {
  token?: string
  credential?: string
}

export function slackConnector(options: SlackOptions = {}): Connector {
  const credential = options.credential ?? "slack_token"
  return defineConnector({
    name: "slack",
    description: "Slack Web API connector",
    actions: {
      postMessage: {
        description: "Post a message to a Slack channel.",
        input: { channel: "string", text: "string" },
        async run(input, context) {
          const token = options.token ?? (await context.credentials.get(credential))
          if (!token) throw new Error("Slack token is missing")
          return slack(context.fetch, token, "chat.postMessage", { channel: input.channel, text: input.text })
        },
      },
      listChannels: {
        description: "List Slack conversations.",
        input: {},
        async run(_input, context) {
          const token = options.token ?? (await context.credentials.get(credential))
          if (!token) throw new Error("Slack token is missing")
          return slack(context.fetch, token, "conversations.list", {})
        },
      },
    },
  })
}

async function slack(fetchImpl: typeof fetch, token: string, method: string, body: Record<string, unknown>) {
  const response = await fetchImpl(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = (await response.json()) as { ok?: boolean; error?: string } & Record<string, unknown>
  if (!response.ok || data.ok === false) throw new Error(`Slack ${method} failed: ${data.error ?? response.status}`)
  return data
}

export interface GitHubOptions {
  token?: string
  credential?: string
  apiBase?: string
}

export function githubConnector(options: GitHubOptions = {}): Connector {
  const credential = options.credential ?? "github_token"
  const apiBase = (options.apiBase ?? "https://api.github.com").replace(/\/+$/, "")
  return defineConnector({
    name: "github",
    description: "GitHub REST API connector",
    actions: {
      createIssue: {
        description: "Create a GitHub issue.",
        input: { owner: "string", repo: "string", title: "string", body: "any" },
        async run(input, context) {
          return github(
            context.fetch,
            await token(options.token, context, credential),
            apiBase,
            "POST",
            `/repos/${input.owner}/${input.repo}/issues`,
            {
              title: input.title,
              body: input.body,
            },
          )
        },
      },
      addComment: {
        description: "Comment on a GitHub issue or pull request.",
        input: { owner: "string", repo: "string", number: "any", body: "string" },
        async run(input, context) {
          return github(
            context.fetch,
            await token(options.token, context, credential),
            apiBase,
            "POST",
            `/repos/${input.owner}/${input.repo}/issues/${input.number}/comments`,
            {
              body: input.body,
            },
          )
        },
      },
      getRepo: {
        description: "Read repository metadata.",
        input: { owner: "string", repo: "string" },
        async run(input, context) {
          return github(
            context.fetch,
            await token(options.token, context, credential),
            apiBase,
            "GET",
            `/repos/${input.owner}/${input.repo}`,
          )
        },
      },
    },
  })
}

async function token(explicit: string | undefined, context: ConnectorContext, name: string) {
  const value = explicit ?? (await context.credentials.get(name))
  if (!value) throw new Error(`Credential ${name} is missing`)
  return value
}

async function github(
  fetchImpl: typeof fetch,
  token: string,
  apiBase: string,
  method: string,
  path: string,
  body?: unknown,
) {
  const response = await fetchImpl(`${apiBase}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : undefined
  if (!response.ok) throw new Error(`GitHub ${method} ${path} failed: ${response.status} ${text.slice(0, 300)}`)
  return parsed
}

export interface WebhookConnectorOptions {
  name?: string
}

export function webhookConnector(options: WebhookConnectorOptions = {}): Connector {
  return defineConnector({
    name: options.name ?? "webhook",
    description: "Send JSON to any webhook URL",
    actions: {
      post: {
        description: "POST a JSON payload to a webhook URL.",
        input: { url: "string", payload: "any", headers: "any" },
        async run(input, context) {
          const response = await context.fetch(input.url, {
            method: "POST",
            headers: { "content-type": "application/json", ...(input.headers ?? {}) },
            body: JSON.stringify(input.payload ?? {}),
          })
          return { status: response.status, ok: response.ok, body: await response.text() }
        },
      },
    },
  })
}

export const catalog = {
  http: httpConnector,
  slack: slackConnector,
  github: githubConnector,
  webhook: webhookConnector,
}

export interface ConnectorRegistryOptions extends ConnectorToolOptions {
  connectors?: readonly Connector[]
}

/** Install connectors once, then hand every action to an agent. */
export class ConnectorRegistry {
  private readonly connectors = new Map<string, Connector>()

  constructor(connectors: readonly Connector[] = []) {
    for (const connector of connectors) this.register(connector)
  }

  register(connector: Connector): this {
    if (this.connectors.has(connector.name)) throw new Error(`connector already registered: ${connector.name}`)
    this.connectors.set(connector.name, connector)
    return this
  }

  get(name: string): Connector | undefined {
    return this.connectors.get(name)
  }

  list(): Connector[] {
    return [...this.connectors.values()]
  }

  catalog(): { name: string; description?: string; actions: string[] }[] {
    return this.list().map((connector) => ({
      name: connector.name,
      description: connector.description,
      actions: Object.keys(connector.actions),
    }))
  }

  tools(names?: readonly string[], options: ConnectorToolOptions = {}): ToolDefinition[] {
    const selected = names?.length ? names.map((name) => this.require(name)) : this.list()
    return selected.flatMap((connector) => connectorTools(connector, options))
  }

  private require(name: string): Connector {
    const connector = this.connectors.get(name)
    if (!connector) throw new Error(`unknown connector: ${name}`)
    return connector
  }
}

export interface EnvironmentOptions {
  name?: string
  variables?: Record<string, string>
  credentials?: CredentialStore
  connectors?: readonly Connector[] | ConnectorRegistry
  fetch?: typeof fetch
}

/** A deployable bundle of config, credentials and installed connectors. */
export class AgentEnvironment {
  readonly name: string
  readonly variables: Record<string, string>
  readonly credentials: CredentialStore
  readonly connectors: ConnectorRegistry
  readonly fetch: typeof fetch

  constructor(options: EnvironmentOptions = {}) {
    this.name = options.name ?? "default"
    this.variables = { ...(options.variables ?? {}) }
    this.credentials = options.credentials ?? envCredentials()
    this.connectors =
      options.connectors instanceof ConnectorRegistry ? options.connectors : new ConnectorRegistry(options.connectors)
    this.fetch = options.fetch ?? globalThis.fetch
  }

  variable(name: string): string | undefined {
    const value = this.variables[name] ?? (typeof process !== "undefined" ? process.env[name] : undefined)
    return value?.replace(
      /\$\{([A-Z0-9_]+)\}/gi,
      (_, key: string) => this.variables[key] ?? (typeof process !== "undefined" ? process.env[key] : "") ?? "",
    )
  }

  tools(names?: readonly string[]): ToolDefinition[] {
    return this.connectors.tools(names, { credentials: this.credentials, fetch: this.fetch })
  }
}

export function environment(options: EnvironmentOptions = {}): AgentEnvironment {
  return new AgentEnvironment(options)
}
/**
 * One generic REST tool for every app the builder connected with a base URL.
 * Credentials are read lazily from the shared credential store.
 */
export function connectedAppsTool(credentials: CredentialStore, options: { name?: string } = {}): ToolDefinition {
  return tool({
    name: options.name ?? "app_request",
    description:
      "Call any connected app by id. Use the app id from the connector catalog, then pass method, path, optional body and headers. The user's stored token is attached automatically.",
    input: { app: "string", method: "any", path: "string", body: "any", headers: "any" },
    permissions: { action: "integration", resource: "app.request" },
    async run(input: Record<string, any>) {
      const app = String(input.app ?? "").trim()
      const base = await credentials.get(`${app}_base_url`)
      if (!base) throw new Error(`No base URL is connected for app "${app}" (credential: ${app}_base_url)`)
      const token = await credentials.get(`${app}_token`)
      const headers: Record<string, string> = {
        ...(input.headers && typeof input.headers === "object" ? (input.headers as Record<string, string>) : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      }
      const body =
        input.body === undefined ? undefined : typeof input.body === "string" ? input.body : JSON.stringify(input.body)
      if (body && !Object.keys(headers).some((key) => key.toLowerCase() === "content-type"))
        headers["content-type"] = "application/json"
      const response = await fetch(`${base.replace(/\/+$/, "")}${input.path ?? ""}`, {
        method: String(input.method ?? "GET").toUpperCase(),
        headers,
        ...(body === undefined ? {} : { body }),
      })
      const text = await response.text()
      let parsed: unknown = text
      try {
        parsed = JSON.parse(text)
      } catch {
        // Keep text.
      }
      return { status: response.status, ok: response.ok, body: parsed }
    },
  })
}
