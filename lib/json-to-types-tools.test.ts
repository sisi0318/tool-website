import { describe, expect, it } from "vitest"

import {
  detectStringFormat,
  generateTypesFromInput,
  getOutputFilename,
  isLikelyJsonSchema,
  JSON_TO_TYPES_LIMITS,
  JSON_TO_TYPES_PRESETS,
  sanitizeRootName,
  type TargetLanguage,
} from "./json-to-types-tools"

describe("json-to-types helpers", () => {
  it("sanitizes root names to valid PascalCase identifiers", () => {
    expect(sanitizeRootName("api-response")).toBe("ApiResponse")
    expect(sanitizeRootName("  user_profile  ")).toBe("UserProfile")
    expect(sanitizeRootName("123order")).toBe("Root123order")
    expect(sanitizeRootName("   ")).toBe("Root")
    expect(sanitizeRootName("---")).toBe("Root")
  })

  it("detects semantic string formats accurately without false positives", () => {
    expect(detectStringFormat("0195c8a2-7b4d-7c1e-9a3f-4e8d2b6c1f0a")).toBe("uuid")
    expect(detectStringFormat("2026-04-12T10:25:30Z")).toBe("date-time")
    expect(detectStringFormat("2026-04-12T10:25:30.123+08:00")).toBe("date-time")
    expect(detectStringFormat("2026-02-30T10:25:30Z")).toBeUndefined()
    expect(detectStringFormat("2026-04-12")).toBe("date")
    expect(detectStringFormat("2026-13-01")).toBeUndefined()
    expect(detectStringFormat("dev@example.com")).toBe("email")
    expect(detectStringFormat("https://tool.example.com/api?a=1")).toBe("uri")
    expect(detectStringFormat("192.168.1.254")).toBe("ipv4")
    expect(detectStringFormat("256.1.1.1")).toBeUndefined()
    expect(detectStringFormat("hello world")).toBeUndefined()
  })

  it("distinguishes JSON Schema from regular JSON objects with type/properties keys", () => {
    expect(
      isLikelyJsonSchema({
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: { id: { type: "integer" } },
      }),
    ).toBe(true)
    expect(
      isLikelyJsonSchema({
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      }),
    ).toBe(true)
    expect(isLikelyJsonSchema({ type: "order", id: 42, status: "paid" })).toBe(false)
    expect(isLikelyJsonSchema({ type: "string", value: "plain payload" })).toBe(false)
    expect(isLikelyJsonSchema([1, 2, 3])).toBe(false)
  })

  it("builds idiomatic filenames and extensions for each language", () => {
    expect(getOutputFilename("OrderResponse", "typescript", "java")).toEqual({
      filename: "order-response.ts",
      extension: ".ts",
    })
    expect(getOutputFilename("OrderResponse", "zod", "java")).toEqual({
      filename: "order-response.schema.ts",
      extension: ".ts",
    })
    expect(getOutputFilename("OrderResponse", "go", "java")).toEqual({
      filename: "order_response.go",
      extension: ".go",
    })
    expect(getOutputFilename("OrderResponse", "rust", "java")).toEqual({
      filename: "order_response.rs",
      extension: ".rs",
    })
    expect(getOutputFilename("OrderResponse", "python", "java")).toEqual({
      filename: "order_response.py",
      extension: ".py",
    })
    expect(getOutputFilename("OrderResponse", "java-kotlin", "java")).toEqual({
      filename: "OrderResponse.java",
      extension: ".java",
    })
    expect(getOutputFilename("OrderResponse", "java-kotlin", "kotlin")).toEqual({
      filename: "OrderResponse.kt",
      extension: ".kt",
    })
  })
})

describe("multi-sample JSON unification & arrays", () => {
  const multiInput = [
    JSON.stringify({
      id: 1,
      email: "a@example.com",
      avatar: "https://example.com/a.png",
      score: 10,
      roles: ["admin"],
      nested: { city: "Shanghai", bio: "hi" },
    }),
    "---",
    JSON.stringify({
      id: 2,
      email: "b@example.com",
      avatar: null,
      score: 10.5,
      roles: [],
      extra_flag: true,
      nested: { bio: null, zip: "200000" },
    }),
  ].join("\n")

  it("auto-detects --- delimited multi-sample JSON and infers optional, nullable, and widened numbers", () => {
    const res = generateTypesFromInput(multiInput, {
      rootName: "User",
      language: "typescript",
      inputMode: "auto",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.summary.detectedKind).toBe("multi-json")
    expect(res.summary.sampleCount).toBe(2)
    expect(res.code).toContain("id: number;")
    expect(res.code).toContain("email: string;")
    expect(res.code).toContain("avatar: string | null;")
    expect(res.code).toContain("roles: string[];")
    expect(res.code).toContain("extra_flag?: boolean;")
    expect(res.code).toContain("city?: string;")
    expect(res.code).toContain("bio: string | null;")
    expect(res.code).toContain("zip?: string;")

    // Verify integer + float widens to float64 in Go
    const goRes = generateTypesFromInput(multiInput, {
      rootName: "User",
      language: "go",
      inputMode: "auto",
    })
    expect(goRes.ok).toBe(true)
    if (goRes.ok) {
      expect(goRes.code).toContain("ID")
      expect(goRes.code).toContain("int64")
      expect(goRes.code).toContain("Score")
      expect(goRes.code).toContain("float64")
      expect(goRes.code).toContain('*string')
      expect(goRes.code).toContain('json:"extra_flag,omitempty"')
    }
  })

  it("auto-detects JSONL / NDJSON multi-sample input", () => {
    const jsonl = '{"id":1,"name":"a"}\n{"id":2,"name":null,"tag":"beta"}'
    const res = generateTypesFromInput(jsonl, { rootName: "Row", language: "typescript" })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.summary.detectedKind).toBe("multi-json")
    expect(res.summary.sampleCount).toBe(2)
    expect(res.code).toContain("name: string | null;")
    expect(res.code).toContain("tag?: string;")
  })

  it("handles empty arrays, heterogeneous union arrays, and cross-element object merging", () => {
    const input = JSON.stringify({
      empty_list: [],
      mixed: [1, "two", true],
      items: [
        { sku: "A", price: 10 },
        { sku: "B", price: 12.5, note: "promo" },
      ],
    })
    const ts = generateTypesFromInput(input, { rootName: "Cart", language: "typescript" })
    expect(ts.ok).toBe(true)
    if (!ts.ok) return
    expect(ts.code).toContain("empty_list: unknown[];")
    expect(ts.code).toContain("mixed: (number | string | boolean)[];")
    expect(ts.code).toContain("items: Item[];")
    expect(ts.code).toContain("note?: string;")

    const zod = generateTypesFromInput(input, { rootName: "Cart", language: "zod" })
    expect(zod.ok).toBe(true)
    if (!zod.ok) return
    expect(zod.code).toContain("empty_list: z.array(z.unknown()),")
    expect(zod.code).toContain("mixed: z.array(z.union([z.number().int(), z.string(), z.boolean()])),")
    expect(zod.code).toContain("price: z.number(),")
    expect(zod.code).toContain("note: z.string().optional(),")
  })

  it("supports explicit multi-json mode on a top-level array of sample objects", () => {
    const input = JSON.stringify([
      { id: 1, title: "one" },
      { id: 2, title: "two", draft: true },
    ])
    const res = generateTypesFromInput(input, {
      rootName: "Post",
      inputMode: "multi-json",
      language: "typescript",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.summary.sampleCount).toBe(2)
    expect(res.code).toContain("export interface Post {")
    expect(res.code).toContain("draft?: boolean;")
  })
})

describe("TypeScript & Zod generators", () => {
  const sample = JSON.stringify({
    id: "0195c8a2-7b4d-7c1e-9a3f-4e8d2b6c1f0a",
    email: "dev@example.com",
    homepage: "https://example.com",
    created_at: "2026-04-12T10:00:00Z",
    ip: "10.0.0.1",
    "content-type": "application/json",
    "2fa": true,
    nested: { ok: true },
  })

  it("respects TypeScript kind, export, readonly, inline nesting, and key quoting", () => {
    const res = generateTypesFromInput(sample, {
      rootName: "Event",
      language: "typescript",
      tsKind: "type",
      tsExport: false,
      tsReadonly: true,
      extractNestedTypes: false,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code.startsWith("type Event = {")).toBe(true)
    expect(res.code).not.toContain("export ")
    expect(res.code).toContain('readonly "content-type": string;')
    expect(res.code).toContain('readonly "2fa": boolean;')
    expect(res.code).toContain("readonly nested: {\n    readonly ok: boolean;\n  };")
  })

  it("generates idiomatic Zod schemas with semantic formats, bottom-up order, and z.infer", () => {
    const res = generateTypesFromInput(sample, {
      rootName: "Event",
      language: "zod",
      inferStringFormats: true,
      extractNestedTypes: true,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code).toContain('import { z } from "zod";')
    expect(res.code).toContain("id: z.string().uuid(),")
    expect(res.code).toContain("email: z.string().email(),")
    expect(res.code).toContain("homepage: z.string().url(),")
    expect(res.code).toContain("created_at: z.string().datetime(),")
    expect(res.code).toContain('ip: z.string().ip({ version: "v4" }),')
    expect(res.code).toContain("export type Event = z.infer<typeof EventSchema>;")
    // Dependency declared before root
    expect(res.code.indexOf("NestedSchema")).toBeLessThan(res.code.indexOf("export const EventSchema"))

    // Turning off format inference emits plain z.string()
    const plain = generateTypesFromInput(sample, {
      rootName: "Event",
      language: "zod",
      inferStringFormats: false,
    })
    expect(plain.ok).toBe(true)
    if (plain.ok) {
      expect(plain.code).toContain("email: z.string(),")
      expect(plain.code).not.toContain(".email()")
    }
  })

  it("wraps nested readonly arrays in parentheses for valid TypeScript syntax", () => {
    const nested = JSON.stringify({
      matrix: [
        [1, 2],
        [3, 4],
      ],
      cube: [[["a"]]],
    })
    const res = generateTypesFromInput(nested, {
      rootName: "Grid",
      language: "typescript",
      tsReadonly: true,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code).not.toContain("readonly readonly")
    expect(res.code).toContain("readonly matrix: readonly (readonly number[])[];")
    expect(res.code).toContain("readonly cube: readonly (readonly (readonly string[])[])[];")
  })

  it("deduplicates colliding Zod schema constant names (e.g. user vs user_schema)", () => {
    const colliding = JSON.stringify({
      user: { a: 1 },
      user_schema: { b: 2 },
    })
    const res = generateTypesFromInput(colliding, {
      rootName: "Payload",
      language: "zod",
      extractNestedTypes: true,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const decls = Array.from(res.code.matchAll(/export const (\w+)\s*=/g)).map((m) => m[1])
    expect(new Set(decls).size).toBe(decls.length)
    expect(decls).toContain("UserSchema")
    expect(decls).toContain("UserSchema2")
    expect(res.code).toContain("user: UserSchema,")
    expect(res.code).toContain("user_schema: UserSchema2,")

    // Also verify when root itself is "User" and contains a child "user_schema"
    const rootCollide = generateTypesFromInput(JSON.stringify({ user_schema: { b: 2 } }), {
      rootName: "User",
      language: "zod",
      extractNestedTypes: true,
    })
    expect(rootCollide.ok).toBe(true)
    if (!rootCollide.ok) return
    const rootDecls = Array.from(rootCollide.code.matchAll(/export const (\w+)\s*=/g)).map(
      (m) => m[1],
    )
    expect(new Set(rootDecls).size).toBe(rootDecls.length)
    expect(rootCollide.code).toContain("user_schema: UserSchema2,")
    expect(rootCollide.code).toContain("export type User = z.infer<typeof UserSchema>;")
  })
})

describe("Go, Rust, Python, Java & Kotlin keyword collisions and special keys", () => {
  const tricky = [
    JSON.stringify({
      type: "event",
      match: 42,
      self: true,
      class: "A",
      default: 1.5,
      "content-type": "json",
      user_id: 1,
      userId: 2,
      empty_obj: {},
    }),
    "---",
    JSON.stringify({
      type: "event",
      match: 99,
      self: false,
      class: "B",
      default: null,
      "content-type": "json",
      user_id: 3,
      userId: 4,
      empty_obj: {},
      opt_count: 5,
    }),
  ].join("\n")

  it("generates compilable Go structs with deduplicated fields, pointers, and json tags", () => {
    const res = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "go",
      goOmitEmpty: true,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code).toContain("package types")
    expect(res.code).toContain("type Payload struct {")
    expect(res.code).toContain("UserID")
    expect(res.code).toContain("UserID2")
    expect(res.code).toContain('json:"user_id"')
    expect(res.code).toContain('json:"userId"')
    expect(res.code).toContain('json:"content-type"')
    expect(res.code).toContain("*float64")
    expect(res.code).toContain('*int64')
    expect(res.code).toContain('json:"opt_count,omitempty"')
    expect(res.code).toContain("type EmptyObj struct{}")
  })

  it("generates Rust serde structs escaping keywords (r#type, r#match, self_field) and renames", () => {
    const res = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "rust",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code).toContain("#[derive(Debug, Clone, Serialize, Deserialize)]")
    expect(res.code).toContain("pub r#type: String,")
    expect(res.code).toContain("pub r#match: i64,")
    expect(res.code).toContain("pub self_field: bool,")
    expect(res.code).toContain('#[serde(rename = "self")]')
    expect(res.code).toContain('#[serde(rename = "content-type")]')
    expect(res.code).toContain('#[serde(rename = "userId")]')
    expect(res.code).toContain("pub user_id_2: i64,")
    expect(res.code).toContain("pub default: Option<f64>,")
    expect(res.code).toContain("pub opt_count: Option<i64>,")
  })

  it("generates Python Pydantic v2 BaseModel with Field(alias=...) and TypedDict functional fallback", () => {
    const pydantic = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "python",
      pythonStyle: "pydantic",
    })
    expect(pydantic.ok).toBe(true)
    if (!pydantic.ok) return
    expect(pydantic.code).toContain("from pydantic import BaseModel, ConfigDict, Field")
    expect(pydantic.code).toContain("model_config = ConfigDict(populate_by_name=True)")
    expect(pydantic.code).toContain('type_: str = Field(alias="type")')
    expect(pydantic.code).toContain('class_: str = Field(alias="class")')
    expect(pydantic.code).toContain('content_type: str = Field(alias="content-type")')
    expect(pydantic.code).toContain('user_id_2: int = Field(alias="userId")')
    expect(pydantic.code).toContain("default: Optional[float] = None")
    expect(pydantic.code).toContain("opt_count: Optional[int] = None")

    const typedDict = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "python",
      pythonStyle: "typeddict",
    })
    expect(typedDict.ok).toBe(true)
    if (!typedDict.ok) return
    // Because of "content-type" and "class", Payload uses functional TypedDict syntax
    expect(typedDict.code).toContain('Payload = TypedDict("Payload", {')
    expect(typedDict.code).toContain('"content-type": str,')
    expect(typedDict.code).toContain('"opt_count": NotRequired[int],')
    expect(typedDict.code).toContain('"default": Optional[float],')
  })

  it("generates Java records and Kotlin data classes with annotations, boxed nullable primitives, and empty class safety", () => {
    const java = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "java-kotlin",
      jvmStyle: "java",
    })
    expect(java.ok).toBe(true)
    if (!java.ok) return
    expect(java.code).toContain("import com.fasterxml.jackson.annotation.JsonProperty;")
    expect(java.code).toContain("public record Payload(")
    expect(java.code).toContain('@JsonProperty("class") String classValue')
    expect(java.code).toContain('@JsonProperty("default") Double defaultValue')
    expect(java.code).toContain('@JsonProperty("opt_count") Long optCount')
    expect(java.code).toContain('@JsonProperty("userId") long userId2')

    const kotlin = generateTypesFromInput(tricky, {
      rootName: "Payload",
      language: "java-kotlin",
      jvmStyle: "kotlin",
    })
    expect(kotlin.ok).toBe(true)
    if (!kotlin.ok) return
    expect(kotlin.code).toContain("import kotlinx.serialization.SerialName")
    expect(kotlin.code).toContain("import kotlinx.serialization.Serializable")
    expect(kotlin.code).toContain('@SerialName("class")\n    val `class`: String')
    expect(kotlin.code).toContain('@SerialName("content-type")\n    val contentType: String')
    expect(kotlin.code).toContain("val default: Double? = null")
    expect(kotlin.code).toContain("val optCount: Long? = null")
    // Empty object uses `class`, not invalid `data class EmptyObj()`
    expect(kotlin.code).toContain("@Serializable\nclass EmptyObj")
  })
})

describe("JSON Schema ($defs, $ref, combinators, cycle protection)", () => {
  it("resolves $defs/$ref DAG reuse, required/optional, nullable, enum, oneOf, allOf, and additionalProperties", () => {
    const schema = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["id", "billing", "meta", "combined"],
      properties: {
        id: { type: "string", format: "uuid" },
        status: { type: "string", enum: ["active", "archived"] },
        billing: { $ref: "#/$defs/Address" },
        shipping: { $ref: "#/$defs/Address", nullable: true },
        meta: { type: "object", additionalProperties: { type: "integer" } },
        choice: { oneOf: [{ type: "string" }, { type: "integer" }] },
        combined: {
          allOf: [
            { type: "object", required: ["a"], properties: { a: { type: "string" } } },
            { type: "object", required: ["b"], properties: { b: { type: "boolean" } } },
          ],
        },
      },
      $defs: {
        Address: {
          type: "object",
          required: ["city"],
          properties: {
            city: { type: "string" },
            line2: { type: ["string", "null"] },
          },
        },
      },
    })

    const ts = generateTypesFromInput(schema, { rootName: "Customer", language: "typescript" })
    expect(ts.ok).toBe(true)
    if (!ts.ok) return
    expect(ts.summary.detectedKind).toBe("schema")
    expect(ts.summary.defsCount).toBe(1)
    expect(ts.code).toContain("billing: Address;")
    expect(ts.code).toContain("shipping?: Address | null;")
    expect(ts.code).toContain('status?: "active" | "archived";')
    expect(ts.code).toContain("meta: Record<string, number>;")
    expect(ts.code).toContain("choice?: string | number;")
    expect(ts.code).toContain("a: string;")
    expect(ts.code).toContain("b: boolean;")
    // Address should be deduplicated (defined only once)
    expect(ts.code.match(/export interface Address\b/g)?.length).toBe(1)

    const rust = generateTypesFromInput(schema, { rootName: "Customer", language: "rust" })
    expect(rust.ok).toBe(true)
    if (rust.ok) {
      expect(rust.code).toContain("use std::collections::HashMap;")
      expect(rust.code).toContain("pub meta: HashMap<String, i64>,")
    }
  })

  it("safely blocks direct and indirect circular $ref without hanging", () => {
    const selfCycle = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: {
        Node: {
          type: "object",
          properties: {
            value: { type: "string" },
            next: { $ref: "#/$defs/Node" },
          },
        },
      },
      $ref: "#/$defs/Node",
    })
    const res1 = generateTypesFromInput(selfCycle)
    expect(res1.ok).toBe(false)
    if (!res1.ok) {
      expect(res1.error.code).toBe("circularRef")
      expect(res1.error.ref).toBe("#/$defs/Node")
    }

    const mutualCycle = JSON.stringify({
      definitions: {
        A: { $ref: "#/definitions/B" },
        B: { $ref: "#/definitions/A" },
      },
      $ref: "#/definitions/A",
    })
    const res2 = generateTypesFromInput(mutualCycle, { inputMode: "schema" })
    expect(res2.ok).toBe(false)
    if (!res2.ok) {
      expect(res2.error.code).toBe("circularRef")
    }
  })

  it("rejects unresolved or external $ref pointers", () => {
    const external = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $ref: "https://example.com/other.json",
    })
    const res = generateTypesFromInput(external)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.code).toBe("unresolvedRef")
    }
  })

  it("enforces $ref recursion depth limit on long non-cyclic chains", () => {
    const defs: Record<string, unknown> = {}
    const chainLen = JSON_TO_TYPES_LIMITS.maxRefDepth + 3
    for (let i = 0; i < chainLen; i += 1) {
      defs[`Step${i}`] =
        i === chainLen - 1 ? { type: "string" } : { $ref: `#/$defs/Step${i + 1}` }
    }
    const schema = JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: defs,
      $ref: "#/$defs/Step0",
    })
    const res = generateTypesFromInput(schema)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.code).toBe("refDepthExceeded")
    }
  })
})

describe("defensive resource budgets & error locations", () => {
  it("rejects empty input, oversized payloads, excessive nesting depth, and excessive named types", () => {
    const empty = generateTypesFromInput("   \n  ")
    expect(empty.ok).toBe(false)
    if (!empty.ok) expect(empty.error.code).toBe("emptyInput")

    const huge = `{"a":"${"x".repeat(JSON_TO_TYPES_LIMITS.maxInputBytes + 32)}"}`
    const tooLarge = generateTypesFromInput(huge)
    expect(tooLarge.ok).toBe(false)
    if (!tooLarge.ok) expect(tooLarge.error.code).toBe("inputTooLarge")

    let deep: unknown = { leaf: true }
    for (let i = 0; i < JSON_TO_TYPES_LIMITS.maxDepth + 2; i += 1) {
      deep = { child: deep }
    }
    const tooDeep = generateTypesFromInput(JSON.stringify(deep))
    expect(tooDeep.ok).toBe(false)
    if (!tooDeep.ok) expect(tooDeep.error.code).toBe("maxDepthExceeded")

    const wide: Record<string, unknown> = {}
    for (let i = 0; i < JSON_TO_TYPES_LIMITS.maxNamedTypes + 5; i += 1) {
      wide[`obj_${i}`] = { [`k_${i}`]: i }
    }
    const tooManyTypes = generateTypesFromInput(JSON.stringify(wide))
    expect(tooManyTypes.ok).toBe(false)
    if (!tooManyTypes.ok) expect(tooManyTypes.error.code).toBe("maxTypesExceeded")
  })

  it("reports accurate global line numbers for broken multi-sample chunks", () => {
    const broken = '{"ok": true}\n---\n{\n  "bad": [1, 2\n}'
    const res = generateTypesFromInput(broken, { inputMode: "auto" })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.code).toBe("invalidJson")
      expect(res.error.sampleIndex).toBe(2)
      expect(res.error.location?.line).toBeGreaterThanOrEqual(4)
    }
  })

  it("handles prototype-polluting keys like __proto__ and constructor safely", () => {
    const raw = '{"__proto__":{"polluted":true},"constructor":"safe","toString":123}'
    const res = generateTypesFromInput(raw, { rootName: "SafeObj", language: "typescript" })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.code).toContain("__proto__: Proto;")
    expect(res.code).toContain("constructor: string;")
    expect(res.code).toContain("toString: number;")
  })

  it("generates valid output for all 3 built-in presets across all 6 target languages", () => {
    const languages: TargetLanguage[] = ["typescript", "zod", "go", "rust", "python", "java-kotlin"]
    for (const preset of Object.values(JSON_TO_TYPES_PRESETS)) {
      for (const language of languages) {
        const res = generateTypesFromInput(preset.content, {
          rootName: preset.rootName,
          inputMode: preset.inputMode,
          language,
        })
        expect(res.ok, `${preset.id} -> ${language}`).toBe(true)
        if (res.ok) {
          expect(res.code.length).toBeGreaterThan(40)
        }
      }
    }
  })

  it("supports Draft-07 definitions with RFC 6901 escaped pointers and class-syntax TypedDict", () => {
    const schema = JSON.stringify({
      definitions: {
        "user/profile~v1": {
          type: "object",
          required: ["display_name"],
          properties: {
            display_name: { type: "string" },
            nickname: { type: ["string", "null"] },
          },
        },
      },
      $ref: "#/definitions/user~1profile~0v1",
    })
    const py = generateTypesFromInput(schema, {
      rootName: "Profile",
      inputMode: "schema",
      language: "python",
      pythonStyle: "typeddict",
    })
    expect(py.ok).toBe(true)
    if (!py.ok) return
    expect(py.code).toContain("class Profile(TypedDict):")
    expect(py.code).toContain("display_name: str")
    expect(py.code).toContain("nickname: NotRequired[Optional[str]]")
  })
})
