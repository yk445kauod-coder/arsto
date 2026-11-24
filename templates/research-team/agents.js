/* global process */
import { Agent, Team, providers } from "arsto"

const model = providers.openaiCompatible({
  baseURL: process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
  apiKey: process.env.ARSTO_API_KEY ?? "local",
  model: process.env.ARSTO_MODEL ?? "llama3.1",
})

const researcher = new Agent({ name: "researcher", instructions: "Find concrete facts and cite sources.", model })
const writer = new Agent({ name: "writer", instructions: "Turn research into a short, clear brief.", model })

export const team = new Team({ agents: [researcher, writer], mode: "sequential" })
