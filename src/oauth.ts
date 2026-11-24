import { defineConnector, type Connector } from "./integrations.js"

export interface OAuth2Config {
  clientId: string
  clientSecret?: string
  authorizationURL: string
  tokenURL: string
  redirectURI?: string
  scopes?: string[]
  /** "basic" sends HTTP Basic auth, "post" puts the secret in the form body. */
  clientAuth?: "basic" | "post" | "none"
  authorizationParams?: Record<string, string>
  tokenParams?: Record<string, string>
  fetch?: typeof fetch
}

export interface OAuth2Token {
  access_token: string
  token_type?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  id_token?: string
  [key: string]: unknown
}

export interface AuthorizationOptions {
  state?: string
  codeChallenge?: string
  codeChallengeMethod?: "S256" | "plain"
  redirectURI?: string
  scopes?: string[]
  params?: Record<string, string>
}

export interface TokenOptions {
  codeVerifier?: string
  redirectURI?: string
  params?: Record<string, string>
}

/** Provider-neutral OAuth 2.0 authorization-code client (PKCE supported). */
export class OAuth2Client {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly config: OAuth2Config) {
    if (!config.clientId || !config.authorizationURL || !config.tokenURL)
      throw new Error("oauth2() requires clientId, authorizationURL and tokenURL")
    this.fetchImpl = config.fetch ?? globalThis.fetch
  }

  authorizationUrl(options: AuthorizationOptions = {}): string {
    const url = new URL(this.config.authorizationURL)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("client_id", this.config.clientId)
    const redirect = options.redirectURI ?? this.config.redirectURI
    if (redirect) url.searchParams.set("redirect_uri", redirect)
    const scopes = options.scopes ?? this.config.scopes
    if (scopes?.length) url.searchParams.set("scope", scopes.join(" "))
    if (options.state) url.searchParams.set("state", options.state)
    if (options.codeChallenge) {
      url.searchParams.set("code_challenge", options.codeChallenge)
      url.searchParams.set("code_challenge_method", options.codeChallengeMethod ?? "S256")
    }
    for (const [key, value] of Object.entries({ ...this.config.authorizationParams, ...options.params }))
      url.searchParams.set(key, value)
    return url.toString()
  }

  async exchangeCode(code: string, options: TokenOptions = {}): Promise<OAuth2Token> {
    return this.token({
      grant_type: "authorization_code",
      code,
      ...((options.redirectURI ?? this.config.redirectURI)
        ? { redirect_uri: options.redirectURI ?? this.config.redirectURI }
        : {}),
      ...(options.codeVerifier ? { code_verifier: options.codeVerifier } : {}),
      ...options.params,
    })
  }

  async refresh(refreshToken: string, params: Record<string, string> = {}): Promise<OAuth2Token> {
    return this.token({ grant_type: "refresh_token", refresh_token: refreshToken, ...params })
  }

  async clientCredentials(params: Record<string, string> = {}): Promise<OAuth2Token> {
    return this.token({ grant_type: "client_credentials", ...params })
  }

  private async token(body: Record<string, string | undefined>): Promise<OAuth2Token> {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries({ ...body, ...this.config.tokenParams }))
      if (value !== undefined) form.set(key, value)
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    }
    if (this.config.clientAuth === "basic" && this.config.clientSecret) {
      headers.authorization = `Basic ${base64(`${this.config.clientId}:${this.config.clientSecret}`)}`
    } else if (this.config.clientAuth !== "none") {
      form.set("client_id", this.config.clientId)
      if (this.config.clientSecret) form.set("client_secret", this.config.clientSecret)
    }
    const response = await this.fetchImpl(this.config.tokenURL, { method: "POST", headers, body: form })
    const text = await response.text()
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      data = Object.fromEntries(new URLSearchParams(text))
    }
    if (!response.ok || !data.access_token)
      throw new Error(
        `OAuth token request failed: ${response.status} ${data?.error_description ?? data?.error ?? text.slice(0, 300)}`,
      )
    return data as OAuth2Token
  }
}

export function oauth2(config: OAuth2Config): OAuth2Client {
  return new OAuth2Client(config)
}

export interface PkcePair {
  verifier: string
  challenge: string
  method: "S256"
}

async function webCrypto(): Promise<Crypto> {
  const existing = (globalThis as { crypto?: Crypto }).crypto
  if (existing?.getRandomValues) return existing
  const nodeCrypto = await import("node:crypto")
  return nodeCrypto.webcrypto as unknown as Crypto
}

/** RFC 7636 PKCE verifier + S256 challenge. */
export async function pkce(): Promise<PkcePair> {
  const crypto = await webCrypto()
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const verifier = base64url(bytes)
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(new Uint8Array(digest)), method: "S256" }
}

export interface OAuthConnectorOptions {
  name: string
  baseURL: string
  oauth: OAuth2Config
  /** Credential name holding the access token (or a JSON OAuth token). */
  credential?: string
  headers?: Record<string, string>
  redirectURI?: string
  scopes?: string[]
}

/**
 * A ready-to-use connector for any OAuth 2.0 API. The builder supplies the
 * client id/secret and the user token; Arsto never pays for or proxies auth.
 */
export function oauthConnector(options: OAuthConnectorOptions): Connector {
  const credential = options.credential ?? `${options.name}_token`
  const baseURL = options.baseURL.replace(/\/+$/, "")
  const client = oauth2({ ...options.oauth, redirectURI: options.redirectURI ?? options.oauth.redirectURI })
  return defineConnector({
    name: options.name,
    description: `OAuth connector for ${options.name}`,
    actions: {
      authorizationUrl: {
        description: "Build the OAuth authorization URL for this connector.",
        input: { state: "string", codeChallenge: "string", redirectURI: "string" },
        async run(input) {
          return client.authorizationUrl({
            state: input.state,
            codeChallenge: input.codeChallenge,
            ...(input.redirectURI ? { redirectURI: input.redirectURI } : {}),
            ...(options.scopes ? { scopes: options.scopes } : {}),
          })
        },
      },
      request: {
        description: "Call the app's REST API with the user's stored OAuth token.",
        input: { method: "any", path: "string", body: "any", headers: "any" },
        async run(input, context) {
          const stored = await context.credentials.get(credential)
          if (!stored) throw new Error(`OAuth token is missing (credential: ${credential})`)
          let token: OAuth2Token
          try {
            token = JSON.parse(stored) as OAuth2Token
          } catch {
            token = { access_token: stored }
          }
          const headers: Record<string, string> = {
            ...options.headers,
            ...(input.headers && typeof input.headers === "object" ? (input.headers as Record<string, string>) : {}),
            authorization: `${token.token_type ?? "Bearer"} ${token.access_token}`,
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

function base64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return base64(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function base64(value: string): string {
  if (typeof btoa === "function") return btoa(value)
  return Buffer.from(value, "binary").toString("base64")
}
