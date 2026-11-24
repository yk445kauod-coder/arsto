import { describe, expect, it } from "vitest"
import { Agent } from "../src/agent.js"
import { mock } from "../src/providers/index.js"
import { mergeSkillTools, renderSkills, skill } from "../src/skills.js"
import { tool } from "../src/tool.js"

describe("skills", () => {
  it("injects instructions and adds skill tools", async () => {
    const deploy = tool({ name: "deploy", description: "Deploy", input: {}, run: () => "deployed" })
    const release = skill({
      name: "release",
      description: "Ship safely",
      instructions: "Run tests before deploying.",
      tools: [deploy],
    })
    const provider = mock([{ text: "ok" }])
    const agent = new Agent({ model: provider, instructions: "base", skills: [release] })
    expect(agent.tools.map((item) => item.name)).toContain("deploy")
    await agent.run("ship it")
    expect(provider.calls[0]?.messages[0]?.content).toContain("base")
    expect(provider.calls[0]?.messages[0]?.content).toContain("Run tests before deploying.")
  })

  it("renders and merges without duplicates", () => {
    const a = tool({ name: "x", description: "x", input: {}, run: () => 1 })
    const b = tool({ name: "x", description: "new", input: {}, run: () => 2 })
    expect(mergeSkillTools([{ name: "s", instructions: "do", tools: [a, b] }], [a])).toHaveLength(1)
    expect(renderSkills([{ name: "s", instructions: "do" }])).toContain("### s")
  })
})
