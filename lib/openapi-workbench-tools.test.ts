import { describe, expect, it } from "vitest"

import {
  convertOpenApiFormat,
  dereferenceOpenApiContract,
  extractOpenApiEndpoints,
  generateEndpointCurl,
  guardAgainstYamlAliasBomb,
  OPENAPI_WORKBENCH_LIMITS,
  OPENAPI_WORKBENCH_SAMPLES,
  OpenApiWorkbenchError,
  parseOpenApiDocument,
  resolveOpenApiFeature,
  synthesizeExampleFromSchema,
  upgradeOpenApiContract,
  validateIncomingOpenApiBlob,
  validateOpenApiContract,
  validateOpenApiFile,
} from "./openapi-workbench-tools"
import { zhOpenapiWorkbench } from "./translations/zh-namespaces/openapiWorkbench"
import {
  enOpenapiWorkbench,
  enOpenapiWorkbenchToolMeta,
} from "./translations/en-namespaces/openapiWorkbench"

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{(\w+)\}/g) ?? []
  return Array.from(new Set(matches)).sort()
}

describe("openapi-workbench-tools", () => {
  describe("Contract validation (Swagger 2.0 & OpenAPI 3.1)", () => {
    it("validates built-in Swagger 2.0 sample and extracts accurate stats", async () => {
      const result = await validateOpenApiContract(
        OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content,
      )
      expect(result.valid).toBe(true)
      expect(result.specFamily).toBe("swagger-2.0")
      expect(result.specVersion).toBe("Swagger 2.0")
      expect(result.errors).toHaveLength(0)
      expect(result.summary.serversCount).toBe(1)
      expect(result.summary.servers[0]).toBe("https://api.petstore.example.com/v2")
      expect(result.summary.tagsCount).toBe(2)
      expect(result.summary.pathsCount).toBe(3)
      expect(result.summary.operationsCount).toBe(4)
      expect(result.summary.schemasCount).toBe(6)
      expect(result.summary.securitySchemesCount).toBe(1)
    })

    it("validates built-in OpenAPI 3.1 sample and extracts accurate stats", async () => {
      const result = await validateOpenApiContract(
        OPENAPI_WORKBENCH_SAMPLES["openapi31-orders"].content,
      )
      expect(result.valid).toBe(true)
      expect(result.specFamily).toBe("openapi-3.1")
      expect(result.specVersion).toBe("OpenAPI 3.1.0")
      expect(result.errors).toHaveLength(0)
      expect(result.summary.serversCount).toBe(2)
      expect(result.summary.tagsCount).toBe(3)
      expect(result.summary.pathsCount).toBe(4)
      expect(result.summary.operationsCount).toBe(7)
      expect(result.summary.schemasCount).toBe(9)
      expect(result.summary.securitySchemesCount).toBe(1)
    })

    it("reports path-parameter semantic errors with source path and line location", async () => {
      const brokenSpec = [
        "openapi: 3.1.0",
        "info:",
        "  title: Broken Path Param API",
        "  version: 1.0.0",
        "paths:",
        "  /items/{missingId}:",
        "    get:",
        "      summary: Missing path param definition",
        "      responses:",
        '        "200":',
        "          description: OK",
      ].join("\n")

      const result = await validateOpenApiContract(brokenSpec)
      expect(result.valid).toBe(false)
      expect(result.errors.length).toBeGreaterThan(0)
      expect(result.errors[0]?.message).toContain("missingId")
      expect(result.errors[0]?.path).toContain("/paths/")
      expect(result.errors[0]?.line).toBeGreaterThanOrEqual(6)
    })

    it("reports schema errors when required top-level fields are missing", async () => {
      const result = await validateOpenApiContract(
        JSON.stringify({ openapi: "3.1.0", paths: "invalid-not-object" }, null, 2),
      )
      expect(result.valid).toBe(false)
      expect(result.errors.length).toBeGreaterThanOrEqual(1)
    })

    it("converts bidirectionally between YAML and JSON", () => {
      const swaggerYaml = OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content
      const asJson = convertOpenApiFormat(swaggerYaml, "json")
      expect(asJson.format).toBe("json")
      const parsedJson = JSON.parse(asJson.text) as Record<string, unknown>
      expect(parsedJson.swagger).toBe("2.0")

      const backToYaml = convertOpenApiFormat(asJson.text, "yaml")
      expect(backToYaml.format).toBe("yaml")
      expect(backToYaml.text).toContain("swagger:")
      expect(backToYaml.text).toContain("Petstore Legacy API")
    })
  })

  describe("Swagger 2.0 → OpenAPI 3.1 upgrade & $ref dereference", () => {
    it("losslessly upgrades Swagger 2.0 to OpenAPI 3.1.1 with change summary", async () => {
      const upgraded = upgradeOpenApiContract(
        OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content,
        "json",
      )
      expect(upgraded.wasUpgraded).toBe(true)
      expect(upgraded.beforeFamily).toBe("swagger-2.0")
      expect(upgraded.afterFamily).toBe("openapi-3.1")
      expect(upgraded.afterVersion).toContain("3.1")
      expect(upgraded.changes.map((c) => c.key)).toEqual(
        expect.arrayContaining([
          "serversConverted",
          "definitionsMoved",
          "securityMoved",
          "requestBodiesConverted",
          "jsonSchemaAligned",
        ]),
      )

      const parsed = JSON.parse(upgraded.outputText) as {
        openapi: string
        servers: Array<{ url: string }>
        components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> }
      }
      expect(parsed.openapi).toMatch(/^3\.1/)
      expect(parsed.servers[0]?.url).toBe("https://api.petstore.example.com/v2")
      expect(Object.keys(parsed.components.schemas)).toContain("Pet")
      expect(Object.keys(parsed.components.securitySchemes)).toContain("apiKeyAuth")

      // Verify upgraded contract validates cleanly as OpenAPI 3.1
      const validation = await validateOpenApiContract(upgraded.outputText)
      expect(validation.valid).toBe(true)
      expect(validation.specFamily).toBe("openapi-3.1")
    })

    it("preserves an already OpenAPI 3.1 document cleanly", () => {
      const upgraded = upgradeOpenApiContract(
        OPENAPI_WORKBENCH_SAMPLES["openapi31-orders"].content,
        "yaml",
      )
      expect(upgraded.wasUpgraded).toBe(false)
      expect(upgraded.changes).toEqual([{ key: "alreadyLatest" }])
      expect(upgraded.outputText).toContain("openapi:")
    })

    it("dereferences local $ref pointers cleanly", () => {
      const deref = dereferenceOpenApiContract(
        OPENAPI_WORKBENCH_SAMPLES["openapi31-orders"].content,
        "json",
      )
      expect(deref.refsFound).toBeGreaterThan(0)
      expect(deref.refsResolved).toBeGreaterThan(0)
      expect(deref.circularRefsHandled).toBe(0)
      expect(deref.errors).toHaveLength(0)

      const parsed = JSON.parse(deref.outputText) as {
        paths: Record<string, Record<string, unknown>>
      }
      const createOrder = parsed.paths["/orders"]?.post as {
        requestBody: { content: { "application/json": { schema: { properties?: Record<string, unknown> } } } }
      }
      expect(createOrder.requestBody.content["application/json"].schema.properties).toHaveProperty(
        "customerId",
      )
    })

    it("handles circular $ref gracefully without throwing circular JSON serialization error", () => {
      const circularSpec = `openapi: 3.1.0
info:
  title: Recursive Tree API
  version: 1.0.0
paths:
  /nodes/{id}:
    get:
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Node
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/TreeNode"
components:
  schemas:
    TreeNode:
      type: object
      properties:
        id:
          type: string
        parent:
          $ref: "#/components/schemas/TreeNode"
        children:
          type: array
          items:
            $ref: "#/components/schemas/TreeNode"
`
      const derefJson = dereferenceOpenApiContract(circularSpec, "json")
      expect(derefJson.circularRefsHandled).toBeGreaterThan(0)
      expect(derefJson.outputText).toContain("[Circular $ref")
      expect(() => JSON.parse(derefJson.outputText)).not.toThrow()

      const derefYaml = dereferenceOpenApiContract(circularSpec, "yaml")
      expect(derefYaml.circularRefsHandled).toBeGreaterThan(0)
      expect(derefYaml.outputText).toContain("[Circular $ref")
    })
  })

  describe("YAML alias bomb (Billion Laughs) defense", () => {
    it("blocks exponential Billion Laughs YAML alias bombs before parsing", () => {
      const billionLaughs = [
        'a: &a ["lol","lol","lol","lol","lol","lol","lol","lol","lol","lol"]',
        "b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]",
        "c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]",
        "d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c,*c]",
        "e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d,*d]",
        "f: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e,*e]",
      ].join("\n")

      expect(() => guardAgainstYamlAliasBomb(billionLaughs)).toThrow(OpenApiWorkbenchError)
      try {
        parseOpenApiDocument(billionLaughs)
        expect.fail("Expected parseOpenApiDocument to throw yamlAliasBomb")
      } catch (err) {
        expect(err).toBeInstanceOf(OpenApiWorkbenchError)
        expect((err as OpenApiWorkbenchError).code).toBe("yamlAliasBomb")
      }
    })

    it("blocks single-line flow-style Billion Laughs YAML alias bombs", () => {
      const singleLineBomb =
        '---\n{a: &a ["x","x","x","x","x","x","x","x","x","x"], b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a], c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b], d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c,*c], e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d,*d], f: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e,*e]}'
      expect(() => parseOpenApiDocument(singleLineBomb)).toThrowError(/yamlAliasBomb/)
    })

    it("blocks excessive alias count exceeding safety limit", () => {
      const lines = ['base: &base "ok"', "items:"]
      for (let i = 0; i < OPENAPI_WORKBENCH_LIMITS.maxYamlAliases + 10; i += 1) {
        lines.push(`  - *base`)
      }
      expect(() => parseOpenApiDocument(lines.join("\n"))).toThrowError(/yamlAliasBomb/)
    })

    it("blocks self-referencing YAML aliases", () => {
      const selfCycle = "node: &self\n  child: *self\n"
      expect(() => parseOpenApiDocument(selfCycle)).toThrowError(/yamlAliasBomb/)
    })

    it("does not false-positive on asterisks or ampersands inside YAML strings or comments", () => {
      const safeYaml = `openapi: 3.1.0
info:
  title: "R&D *Core* API"
  version: 1.0.0
  description: |
    Supports *wildcard* queries & boolean flags.
    # *notAnAlias &notAnAnchor
paths: {}
`
      const parsed = parseOpenApiDocument(safeYaml)
      expect(parsed.specFamily).toBe("openapi-3.1")
    })
  })

  describe("Endpoints extraction, payload synthesis & cURL generation", () => {
    it("extracts endpoints, parameters, synthesized JSON request body, and cURL for OpenAPI 3.1", () => {
      const catalog = extractOpenApiEndpoints(
        OPENAPI_WORKBENCH_SAMPLES["openapi31-orders"].content,
      )
      expect(catalog.servers).toEqual([
        "https://api.cloudorders.example.com/v3",
        "https://sandbox.cloudorders.example.com/v3",
      ])
      expect(catalog.endpoints).toHaveLength(7)

      const createOrder = catalog.endpoints.find(
        (ep) => ep.method === "POST" && ep.path === "/orders",
      )
      expect(createOrder).toBeDefined()
      expect(createOrder?.requestBody?.contentType).toBe("application/json")
      expect(createOrder?.requestBody?.exampleJson).toContain('"customerId"')
      expect(createOrder?.requestBody?.exampleJson).toContain('"PLAN-PRO-SEAT"')
      expect(createOrder?.curlCommand).toContain("curl -X POST")
      expect(createOrder?.curlCommand).toContain("https://api.cloudorders.example.com/v3/orders")
      expect(createOrder?.curlCommand).toContain("Authorization: Bearer <YOUR_TOKEN>")
      expect(createOrder?.curlCommand).toContain("Content-Type: application/json")
      expect(createOrder?.curlCommand).toContain("-d '")

      const customServerCurl = generateEndpointCurl(
        createOrder!,
        "https://sandbox.cloudorders.example.com/v3",
      )
      expect(customServerCurl).toContain("https://sandbox.cloudorders.example.com/v3/orders")
    })

    it("extracts Swagger 2.0 body parameters, apiKey auth header, and path parameters into cURL", () => {
      const catalog = extractOpenApiEndpoints(
        OPENAPI_WORKBENCH_SAMPLES["swagger2-petstore"].content,
      )
      const createPet = catalog.endpoints.find((ep) => ep.method === "POST" && ep.path === "/pets")
      expect(createPet).toBeDefined()
      expect(createPet?.requestBody?.exampleJson).toContain('"Mochi"')
      expect(createPet?.curlCommand).toContain("X-API-Key: <YOUR_API_KEY>")

      const getPet = catalog.endpoints.find(
        (ep) => ep.method === "GET" && ep.path === "/pets/{petId}",
      )
      expect(getPet?.curlCommand).toContain("/pets/pet_4092")
    })

    it("guards circular schemas during example JSON synthesis without stack overflow", () => {
      const rootDoc = {
        components: {
          schemas: {
            Node: {
              type: "object",
              properties: {
                id: { type: "string", example: "n1" },
                next: { $ref: "#/components/schemas/Node" },
              },
            },
          },
        },
      }
      const example = synthesizeExampleFromSchema(
        { $ref: "#/components/schemas/Node" },
        rootDoc,
      ) as Record<string, unknown>
      expect(example.id).toBe("n1")
      expect(String(example.next)).toContain("[Circular $ref")
    })
  })

  describe("File MIME spoofing & incoming Blob validation + feature resolver", () => {
    it("rejects spoofed MIME types even with .yaml or .json extensions", () => {
      expect(() =>
        validateOpenApiFile({ name: "fake.yaml", size: 128, type: "application/pdf" }),
      ).toThrowError(/invalidFileType/)

      expect(() =>
        validateOpenApiFile({ name: "spoof.json", size: 128, type: "image/png" }),
      ).toThrowError(/invalidFileType/)

      expect(() =>
        validateOpenApiFile({ name: "xss.yaml", size: 128, type: "text/html" }),
      ).toThrowError(/invalidFileType/)

      expect(() =>
        validateOpenApiFile({ name: "empty.yaml", size: 0, type: "application/yaml" }),
      ).toThrowError(/emptyInput/)

      expect(() =>
        validateOpenApiFile({
          name: "huge.yaml",
          size: OPENAPI_WORKBENCH_LIMITS.maxInputBytes + 1,
          type: "application/yaml",
        }),
      ).toThrowError(/inputTooLarge/)
    })

    it("allows valid YAML/JSON MIME types and falls back to extension only for empty/octet-stream MIME", () => {
      expect(() =>
        validateOpenApiFile({ name: "spec.yaml", size: 200, type: "application/yaml" }),
      ).not.toThrow()
      expect(() =>
        validateOpenApiFile({ name: "spec.yml", size: 200, type: "" }),
      ).not.toThrow()
      expect(() =>
        validateOpenApiFile({ name: "spec.json", size: 200, type: "application/octet-stream" }),
      ).not.toThrow()
      expect(() =>
        validateOpenApiFile({ name: "archive.zip", size: 200, type: "application/octet-stream" }),
      ).toThrowError(/invalidFileType/)
    })

    it("validates raw incoming Blobs strictly (rejects empty MIME or non-text MIME)", () => {
      expect(() =>
        validateIncomingOpenApiBlob(new Blob(["%PDF-1.7"], { type: "application/pdf" })),
      ).toThrowError(/invalidFileType/)

      expect(() =>
        validateIncomingOpenApiBlob(new Blob(["openapi: 3.1.0"], { type: "" })),
      ).toThrowError(/invalidFileType/)

      expect(() =>
        validateIncomingOpenApiBlob(
          new Blob(["openapi: 3.1.0"], { type: "application/yaml" }),
        ),
      ).not.toThrow()
    })

    it("resolves ?feature= deep link values accurately", () => {
      expect(resolveOpenApiFeature("validate")).toBe("validate")
      expect(resolveOpenApiFeature("format")).toBe("validate")
      expect(resolveOpenApiFeature("upgrade")).toBe("upgrade")
      expect(resolveOpenApiFeature("dereference")).toBe("upgrade")
      expect(resolveOpenApiFeature("endpoints")).toBe("endpoints")
      expect(resolveOpenApiFeature("curl")).toBe("endpoints")
      expect(resolveOpenApiFeature("unknown-tab")).toBeNull()
    })
  })

  describe("i18n parity (zhOpenapiWorkbench vs enOpenapiWorkbench)", () => {
    it("keeps 100% key and {placeholder} alignment between ZH and EN namespaces", () => {
      const zhKeys = Object.keys(zhOpenapiWorkbench).sort()
      const enKeys = Object.keys(enOpenapiWorkbench).sort()

      expect(enKeys).toEqual(zhKeys)
      expect(enOpenapiWorkbenchToolMeta.name.trim().length).toBeGreaterThan(0)
      expect(enOpenapiWorkbenchToolMeta.description.trim().length).toBeGreaterThan(0)

      for (const key of zhKeys) {
        const zhVal = zhOpenapiWorkbench[key as keyof typeof zhOpenapiWorkbench]
        const enVal = enOpenapiWorkbench[key as keyof typeof enOpenapiWorkbench]
        expect(zhVal.trim().length).toBeGreaterThan(0)
        expect(enVal.trim().length).toBeGreaterThan(0)
        expect(extractPlaceholders(enVal)).toEqual(extractPlaceholders(zhVal))
      }
    })
  })
})
