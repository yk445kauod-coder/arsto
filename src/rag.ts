import { tool, type ToolDefinition } from "./tool.js"
import { makeId } from "./types.js"

export type Embedding = (texts: string[]) => Promise<number[][]>

export interface VectorRecord {
  id: string
  text: string
  embedding: number[]
  metadata?: Record<string, unknown>
}

export interface VectorMatch {
  id: string
  text: string
  score: number
  metadata?: Record<string, unknown>
}

/** Bring your own vector database: Qdrant, pgvector, Vectorize, etc. */
export interface VectorStore {
  upsert(records: readonly VectorRecord[]): Promise<void>
  query(embedding: readonly number[], limit?: number): Promise<VectorMatch[]>
  delete(ids: readonly string[]): Promise<void>
  clear(): Promise<void>
}

/** Zero-dependency, process-local vector store. Good for tests and small RAG apps. */
export class MemoryVectorStore implements VectorStore {
  private records: VectorRecord[] = []

  async upsert(records: readonly VectorRecord[]): Promise<void> {
    for (const record of records) {
      const index = this.records.findIndex((item) => item.id === record.id)
      if (index >= 0) this.records[index] = { ...record }
      else this.records.push({ ...record })
    }
  }

  async query(embedding: readonly number[], limit = 5): Promise<VectorMatch[]> {
    return this.records
      .map((record) => ({
        id: record.id,
        text: record.text,
        metadata: record.metadata,
        score: cosine(embedding, record.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
  }

  async delete(ids: readonly string[]): Promise<void> {
    const remove = new Set(ids)
    this.records = this.records.filter((record) => !remove.has(record.id))
  }

  async clear(): Promise<void> {
    this.records = []
  }
}

export interface RagOptions {
  store?: VectorStore
  embed: Embedding
  chunkSize?: number
  overlap?: number
  topK?: number
  name?: string
}

export class Rag {
  readonly store: VectorStore
  private readonly embed: Embedding
  private readonly chunkSize: number
  private readonly overlap: number
  private readonly topK: number

  constructor(options: RagOptions) {
    this.store = options.store ?? new MemoryVectorStore()
    this.embed = options.embed
    this.chunkSize = options.chunkSize ?? 1_000
    this.overlap = options.overlap ?? 100
    this.topK = options.topK ?? 5
  }

  async add(text: string, metadata: Record<string, unknown> = {}): Promise<string[]> {
    const chunks = chunkText(text, this.chunkSize, this.overlap)
    const embeddings = await this.embed(chunks)
    const records = chunks.map((chunk, index) => ({
      id: makeId("chunk"),
      text: chunk,
      embedding: embeddings[index] ?? [],
      metadata: { ...metadata, chunk: index },
    }))
    await this.store.upsert(records)
    return records.map((record) => record.id)
  }

  async addMany(documents: { text: string; metadata?: Record<string, unknown> }[]): Promise<string[]> {
    const ids: string[] = []
    for (const document of documents) ids.push(...(await this.add(document.text, document.metadata)))
    return ids
  }

  async search(query: string, limit = this.topK): Promise<VectorMatch[]> {
    const [embedding] = await this.embed([query])
    if (!embedding) return []
    return this.store.query(embedding, limit)
  }

  asTool(name = "search_knowledge"): ToolDefinition<{ query: string; limit?: number }> {
    return tool({
      name,
      description: "Search the knowledge base and return the most relevant passages.",
      input: { query: "string", limit: "any" },
      permissions: { action: "read", resource: name },
      run: async ({ query, limit }) => this.search(query, typeof limit === "number" ? limit : this.topK),
    })
  }
}

export function rag(options: RagOptions): Rag {
  return new Rag(options)
}

export function chunkText(text: string, size = 1_000, overlap = 100): string[] {
  if (size <= 0) throw new Error("chunk size must be positive")
  if (overlap < 0 || overlap >= size) throw new Error("overlap must be smaller than chunk size")
  const chunks: string[] = []
  for (let start = 0; start < text.length; start += size - overlap) {
    chunks.push(text.slice(start, start + size))
    if (start + size >= text.length) break
  }
  return chunks.length ? chunks : [""]
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  const length = Math.min(a.length, b.length)
  for (let index = 0; index < length; index++) {
    dot += a[index]! * b[index]!
    normA += a[index]! * a[index]!
    normB += b[index]! * b[index]!
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0
}

export interface OpenAIEmbeddingsOptions {
  baseURL?: string
  apiKey?: string
  model?: string
  fetch?: typeof fetch
  headers?: Record<string, string>
}

export function openaiEmbeddings(options: OpenAIEmbeddingsOptions = {}): Embedding {
  const baseURL = (options.baseURL ?? "https://api.openai.com/v1").replace(/\/+$/, "")
  const model = options.model ?? "text-embedding-3-small"
  const fetchImpl = options.fetch ?? globalThis.fetch
  return async (texts) => {
    const response = await fetchImpl(`${baseURL}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
        ...options.headers,
      },
      body: JSON.stringify({ model, input: texts }),
    })
    if (!response.ok) throw new Error(`embeddings HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`)
    const data = (await response.json()) as { data?: { embedding: number[] }[] }
    return (data.data ?? []).map((item) => item.embedding)
  }
}

export interface WorkersAIEmbeddingsOptions {
  binding: { run(model: string, input: unknown): Promise<unknown> }
  model?: string
}

export function workersAIEmbeddings(options: WorkersAIEmbeddingsOptions): Embedding {
  const model = options.model ?? "@cf/baai/bge-base-en-v1.5"
  return async (texts) => {
    const result = (await options.binding.run(model, { text: texts })) as { data?: number[][] }
    return result.data ?? []
  }
}
