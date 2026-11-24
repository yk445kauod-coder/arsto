// Run after building: node examples/structured-extraction.mjs
import { z } from "zod"
import { Agent } from "../dist/index.js"
import { modelFromEnv } from "./_provider.mjs"

const Invoice = z.object({
  vendor: z.string(),
  total: z.number(),
  currency: z.string().length(3),
  dueDate: z.string(),
})

const agent = new Agent({
  name: "extractor",
  instructions: "Extract structured data. Follow the requested schema exactly.",
  model: modelFromEnv(),
})

const text = "Acme Ltd billed us 1,240.50 USD on invoice #88, due 2026-12-01."
const result = await agent.run(`Extract the invoice:\n${text}`, { schema: Invoice })

if (result.status === "done") console.log(result.output)
else console.error(result.status, result.error)
