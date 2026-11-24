// Run after building: node examples/research-swarm.mjs
import { Agent, Team } from "../dist/index.js"
import { modelFromEnv } from "./_provider.mjs"
import { httpFetch } from "../dist/tools/index.js"

const wiki = httpFetch({ allowlist: ["en.wikipedia.org"], maxBytes: 120_000 })

const historian = new Agent({
  name: "historian",
  instructions: "Research historical facts. Use the http_fetch tool against Wikipedia. Cite the page title.",
  model: modelFromEnv(),
  tools: [wiki],
})

const analyst = new Agent({
  name: "analyst",
  instructions: "Find the current state of the topic. Use http_fetch against Wikipedia. Focus on recent developments.",
  model: modelFromEnv(),
  tools: [wiki],
})

const lead = new Agent({
  name: "lead",
  instructions: "You are the research lead. Delegate to your workers, then combine their findings into a short brief.",
  model: modelFromEnv(),
})

const team = new Team({ agents: [lead, historian, analyst], mode: "supervisor" })
const result = await team.run("Research the history and current state of the Python programming language.")
console.log(result.output)
console.log(`\n[${result.status} · ${result.runs.length} agent run(s)]`)
