import type { JSONSchema, MaybePromise, ToolSpec } from "./types.js"

export type Shorthand = "string" | "number" | "boolean" | "object" | "array" | "any"

/** Minimal structural interface so Zod v3, Zod v4 and Standard Schema work without importing Zod. */
export interface SchemaLike<T = unknown> {
  readonly __type?: T
  safeParse?: (input: unknown) => any
  parse?: (input: unknown) => any
  "~standard"?: { validate: (input: unknown) => any }
  toJSONSchema?: () => unknown
  shape?: Record<string, unknown>
  description?: string
  // Zod v3 and v4 describe their internals differently; read it structurally.
  _def?: unknown
}

export type InputSchema = Record<string, Shorthand | SchemaLike> | SchemaLike

export interface ToolPermission {
  action: string
  resource?: string | ((input: any) => string | undefined)
}

export interface ToolContext {
  agent?: unknown
  runId?: string
  signal?: AbortSignal
  /** Shared swarm blackboard. */
  shared?: { get(key: string): unknown; set(key: string, value: unknown): void; all(): Record<string, unknown> }
  [key: string]: unknown
}

export interface ToolResult<T = unknown> {
  output: T
  observation?: string
  metadata?: Record<string, unknown>
}

export type ToolRun<I = any, O = any> = (input: I, context: ToolContext) => MaybePromise<O | ToolResult<O>>

export interface ToolDefinition<I = any, O = any> {
  readonly name: string
  readonly description: string
  readonly input?: InputSchema
  /** Raw JSON Schema for tools proxied from MCP or other runtimes. */
  readonly inputJsonSchema?: JSONSchema
  readonly output?: SchemaLike<any>
  readonly run: ToolRun<I, O>
  readonly metadata?: Record<string, unknown>
  readonly permissions?: ToolPermission
  /** Internal marker used by handoff tools. */
  readonly handoffTarget?: string
}

export interface ToolOptions<I = any, O = any> {
  name: string
  description: string
  input?: InputSchema
  inputJsonSchema?: JSONSchema
  output?: SchemaLike<any>
  run: ToolRun<I, O>
  metadata?: Record<string, unknown>
  permissions?: ToolPermission
}

/**
 * Declares a tool. Shorthand objects are a tiny contract for simple tools;
 * any Zod schema (v3/v4) or Standard Schema also works.
 */
export function tool<I = any, O = any>(options: ToolOptions<I, O>): ToolDefinition<I, O> {
  if (!options.name.trim()) throw new Error("tool() requires a non-empty name")
  if (!options.description.trim()) throw new Error(`tool(${options.name}) requires a description`)
  if (typeof options.run !== "function") throw new Error(`tool(${options.name}) requires a run function`)
  return {
    name: options.name,
    description: options.description,
    input: options.input,
    inputJsonSchema: options.inputJsonSchema,
    output: options.output,
    run: options.run,
    metadata: options.metadata,
    permissions: options.permissions,
  }
}

export interface ValidationResult<T = unknown> {
  ok: boolean
  value?: T
  errors?: string[]
}

export async function validateInput<T = unknown>(
  schema: InputSchema | undefined,
  value: unknown,
): Promise<ValidationResult<T>> {
  if (schema === undefined) return { ok: true, value: value as T }

  if (isSchemaLike(schema)) return validateSchema<T>(schema as SchemaLike<T>, value)

  if (!isRecord(value)) return { ok: false, errors: ["expected an object"] }

  const errors: string[] = []
  const output: Record<string, unknown> = { ...value }
  for (const [key, type] of Object.entries(schema)) {
    const current = output[key]
    if (isSchemaLike(type)) {
      const result = await validateSchema(type, current)
      if (!result.ok) errors.push(...(result.errors ?? [`${key}: invalid`]).map((message) => `${key}: ${message}`))
      else output[key] = result.value
      continue
    }
    const error = checkShorthand(type, current)
    if (error) errors.push(`${key}: ${error}`)
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: output as T }
}

export async function validateOutput<T = unknown>(
  schema: SchemaLike<T> | undefined,
  value: T,
): Promise<ValidationResult<T>> {
  if (!schema) return { ok: true, value }
  return validateSchema(schema, value)
}

async function validateSchema<T>(schema: SchemaLike<T>, value: unknown): Promise<ValidationResult<T>> {
  if (schema.safeParse) {
    const result = schema.safeParse(value)
    if (result.success) return { ok: true, value: result.data }
    return { ok: false, errors: formatIssues(result.error.issues, result.error.message) }
  }
  if (schema["~standard"]) {
    const result = await schema["~standard"].validate(value)
    if (!result.issues?.length) return { ok: true, value: (result.value ?? value) as T }
    return { ok: false, errors: formatIssues(result.issues) }
  }
  if (schema.parse) {
    try {
      return { ok: true, value: schema.parse(value) }
    } catch (error) {
      const issues = (error as { issues?: readonly { path?: readonly PropertyKey[]; message: string }[] }).issues
      return { ok: false, errors: formatIssues(issues, error instanceof Error ? error.message : String(error)) }
    }
  }
  return { ok: true, value: value as T }
}

function formatIssues(
  issues: readonly { path?: readonly PropertyKey[]; message: string }[] | undefined,
  fallback?: string,
) {
  if (!issues?.length) return [fallback ?? "invalid value"]
  return issues.map((issue) => {
    const path = (issue.path ?? []).map(String).join(".")
    return path ? `${path}: ${issue.message}` : issue.message
  })
}

function checkShorthand(type: Shorthand, value: unknown): string | undefined {
  switch (type) {
    case "any":
      return undefined
    case "string":
      return typeof value === "string" ? undefined : "expected a string"
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? undefined : "expected a finite number"
    case "boolean":
      return typeof value === "boolean" ? undefined : "expected a boolean"
    case "array":
      return Array.isArray(value) ? undefined : "expected an array"
    case "object":
      return isRecord(value) ? undefined : "expected an object"
    default:
      return `unknown shorthand type ${String(type)}`
  }
}

export function isSchemaLike(value: unknown): value is SchemaLike {
  return (
    typeof value === "object" && value !== null && ("safeParse" in value || "~standard" in value || "parse" in value)
  )
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Converts a tool's input declaration into JSON Schema for prompts and providers. */
export function inputJsonSchema(tool: ToolDefinition): JSONSchema {
  if (tool.inputJsonSchema) return tool.inputJsonSchema
  const schema = tool.input
  if (!schema) return { type: "object", properties: {}, required: [] }
  if (isSchemaLike(schema)) return schemaToJsonSchema(schema)
  const properties: Record<string, JSONSchema> = {}
  for (const [key, value] of Object.entries(schema)) {
    properties[key] = isSchemaLike(value) ? schemaToJsonSchema(value) : shorthandJsonSchema(value)
  }
  return { type: "object", properties, required: Object.keys(properties) }
}

export function schemaToJsonSchema(schema: SchemaLike): JSONSchema {
  if (typeof schema.toJSONSchema === "function") return schema.toJSONSchema() as JSONSchema
  const def = schema._def as
    | { typeName?: string; type?: unknown; description?: string; innerType?: unknown; values?: readonly unknown[] }
    | undefined
  const description = schema.description ?? def?.description
  const typeName = def?.typeName ?? (typeof def?.type === "string" ? def.type : undefined)
  if (
    typeName === "ZodOptional" ||
    typeName === "optional" ||
    typeName === "ZodNullable" ||
    typeName === "nullable" ||
    typeName === "ZodDefault" ||
    typeName === "default"
  ) {
    const inner = def && "innerType" in def ? (def.innerType as SchemaLike | undefined) : undefined
    return inner ? schemaToJsonSchema(inner) : { description }
  }
  if (typeName === "ZodString" || typeName === "string")
    return { type: "string", ...(description ? { description } : {}) }
  if (typeName === "ZodNumber" || typeName === "number")
    return { type: "number", ...(description ? { description } : {}) }
  if (typeName === "ZodBoolean" || typeName === "boolean")
    return { type: "boolean", ...(description ? { description } : {}) }
  if (typeName === "ZodArray" || typeName === "array") {
    const inner = def && "innerType" in def ? (def.innerType as SchemaLike | undefined) : undefined
    return { type: "array", items: inner ? schemaToJsonSchema(inner) : {}, ...(description ? { description } : {}) }
  }
  if ((typeName === "ZodEnum" || typeName === "enum") && def?.values)
    return { type: "string", enum: def.values, ...(description ? { description } : {}) }
  if ((typeName === "ZodObject" || typeName === "object") && schema.shape) {
    const properties = Object.fromEntries(
      Object.entries(schema.shape).map(([key, value]) => [key, schemaToJsonSchema(value as SchemaLike)]),
    )
    return { type: "object", properties, required: Object.keys(properties), ...(description ? { description } : {}) }
  }
  return { type: "object", ...(description ? { description } : {}) }
}

function shorthandJsonSchema(type: Shorthand): JSONSchema {
  switch (type) {
    case "string":
      return { type: "string" }
    case "number":
      return { type: "number" }
    case "boolean":
      return { type: "boolean" }
    case "array":
      return { type: "array", items: {} }
    case "object":
      return { type: "object" }
    case "any":
      return {}
  }
}

export function toToolSpec(tool: ToolDefinition): ToolSpec {
  return { name: tool.name, description: tool.description, inputSchema: inputJsonSchema(tool) }
}

/** Renders tools as compact, model-readable text for prompt-based providers. */
export function renderToolSpecs(tools: readonly ToolDefinition[]): string {
  if (!tools.length) return "No tools are available. Reply with a final answer."
  return tools
    .map((item) => `### ${item.name}\n${item.description}\nInput JSON schema: ${JSON.stringify(inputJsonSchema(item))}`)
    .join("\n\n")
}

export interface ExecutedTool {
  ok: boolean
  output?: unknown
  observation: string
  error?: string
}

/** Executes a tool and always returns an observation instead of throwing. */
export async function executeTool(
  tool: ToolDefinition,
  input: unknown,
  context: ToolContext = {},
): Promise<ExecutedTool> {
  const validation = await validateInput(tool.input, input)
  if (!validation.ok) {
    const message = `Invalid input for tool "${tool.name}": ${(validation.errors ?? []).join("; ")}`
    return { ok: false, error: message, observation: `Error: ${message}` }
  }
  try {
    const result = await tool.run(validation.value, context)
    const value = isToolResult(result) ? result.output : result
    const outputValidation = await validateOutput(tool.output, value)
    if (!outputValidation.ok) {
      const message = `Invalid output from tool "${tool.name}": ${(outputValidation.errors ?? []).join("; ")}`
      return { ok: false, error: message, observation: `Error: ${message}` }
    }
    if (isToolResult(result)) {
      return {
        ok: true,
        output: result.output,
        observation: result.observation ?? stringify(result.output),
      }
    }
    return { ok: true, output: result, observation: stringify(result) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message, observation: `Error: ${message}` }
  }
}

function isToolResult(value: unknown): value is ToolResult {
  return (
    isRecord(value) &&
    "output" in value &&
    Object.keys(value).every((key) => ["output", "observation", "metadata"].includes(key))
  )
}

export function stringify(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}
