import { describe, expect, it } from "vitest"
import { MemoryVectorStore, chunkText, cosine, openaiEmbeddings, rag, workersAIEmbeddings } from "../src/rag.js"
import { executeTool } from "../src/tool.js"

const embed = async (texts: string[]) =>
  texts.map((text) => [text.length, text.split("cat").length - 1, text.split("dog").length - 1])

describe("RAG", () => {
  it("adds text and retrieves the closest passage", async () => {
    const store = new MemoryVectorStore()
    const knowledge = rag({ store, embed, chunkSize: 200 })
    await knowledge.add("cats are independent animals", { source: "cats" })
    await knowledge.add("dogs are loyal animals", { source: "dogs" })
    const matches = await knowledge.search("cat cat", 1)
    expect(matches[0]?.text).toContain("cats")
    expect(matches[0]?.metadata?.source).toBe("cats")
  })

  it("exposes retrieval as a normal tool", async () => {
    const knowledge = rag({ embed })
    await knowledge.add("arsto is an agent library")
    const result = await executeTool(knowledge.asTool(), { query: "arsto" })
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.observation)[0].text).toContain("arsto")
  })

  it("chunks with overlap", () => {
    expect(chunkText("abcdefghij", 4, 1)).toEqual(["abcd", "defg", "ghij"])
  })

  it("computes cosine similarity", () => {
    expect(cosine([1, 0], [1, 0])).toBe(1)
    expect(cosine([1, 0], [0, 1])).toBe(0)
  })

  it("supports OpenAI-compatible and Workers AI embeddings", async () => {
    const openai = openaiEmbeddings({
      apiKey: "k",
      fetch: (async () => new Response(JSON.stringify({ data: [{ embedding: [1, 2, 3] }] }))) as typeof fetch,
    })
    expect(await openai(["hello"])).toEqual([[1, 2, 3]])

    const workers = workersAIEmbeddings({ binding: { run: async () => ({ data: [[4, 5]] }) } })
    expect(await workers(["hello"])).toEqual([[4, 5]])
  })
})
