import { describe, expect, it } from "vitest"

import {
  appendJsonPath,
  appendJsonPointer,
  buildJsonGraphModel,
  computeDepthCollapsedIds,
  computeInitialCollapsedIds,
  DEFAULT_GRAPH_SVG_THEME,
  detectGraphFormat,
  ensureNodesExpandedWithinBudget,
  exportGraphToSvg,
  formatJsonPath,
  formatJsonPointer,
  getAncestorIds,
  GRAPH_SAMPLE_PRESETS,
  JSON_GRAPH_LIMITS,
  layoutVisibleJsonGraph,
  parseGraphInput,
  planPngExportDimensions,
  searchJsonGraph,
  type LaidOutGraphNode,
} from "./json-graph-tools"

function assertNoOverlap(nodes: readonly LaidOutGraphNode[]) {
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i]
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j]
      const separated =
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x ||
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y
      expect(
        separated,
        `Nodes "${a.node.id}" and "${b.node.id}" overlap: (${a.x},${a.y},${a.width}x${a.height}) vs (${b.x},${b.y},${b.width}x${b.height})`,
      ).toBe(true)
    }
  }
}

describe("json-graph-tools: multi-format parsing & sniffing", () => {
  it("auto-sniffs and parses all three built-in sample presets", () => {
    const jsonRes = parseGraphInput(GRAPH_SAMPLE_PRESETS["api-json"].content, "auto")
    expect(jsonRes.ok).toBe(true)
    if (jsonRes.ok) {
      expect(jsonRes.detectedFormat).toBe("json")
      expect((jsonRes.value as Record<string, unknown>).status).toBe("ok")
    }

    const yamlRes = parseGraphInput(GRAPH_SAMPLE_PRESETS["compose-yaml"].content, "auto")
    expect(yamlRes.ok).toBe(true)
    if (yamlRes.ok) {
      expect(yamlRes.detectedFormat).toBe("yaml")
      expect((yamlRes.value as Record<string, unknown>).name).toBe("edge-platform")
    }

    const xmlRes = parseGraphInput(GRAPH_SAMPLE_PRESETS["config-xml"].content, "auto")
    expect(xmlRes.ok).toBe(true)
    if (xmlRes.ok) {
      expect(xmlRes.detectedFormat).toBe("xml")
      const app = (xmlRes.value as Record<string, Record<string, unknown>>).application
      expect(app["@name"]).toBe("atlas-gateway")
      expect(app["@env"]).toBe("production")
      const db = app.database as Record<string, Record<string, unknown>>
      expect(db.primary["@readOnly"]).toBe(false)
      expect(db.primary["#text"]).toBe("postgres://db-primary:5432/atlas")
    }
  })

  it("supports multi-document YAML and rejects unsafe YAML tags under JSON_SCHEMA", () => {
    const multiDoc = parseGraphInput("---\nkind: ConfigMap\n---\nkind: Service\n", "yaml")
    expect(multiDoc.ok).toBe(true)
    if (multiDoc.ok) {
      expect(Array.isArray(multiDoc.value)).toBe(true)
      expect((multiDoc.value as unknown[]).length).toBe(2)
    }

    const unsafeTag = parseGraphInput("fn: !!js/function 'function(){ return 1 }'", "yaml")
    expect(unsafeTag.ok).toBe(false)
    if (!unsafeTag.ok) {
      expect(unsafeTag.code).toBe("invalidYaml")
    }

    const binaryTag = parseGraphInput("raw: !!binary R0lGODlh", "yaml")
    expect(binaryTag.ok).toBe(false)
    if (!binaryTag.ok) {
      expect(binaryTag.code).toBe("invalidYaml")
    }
  })

  it("blocks YAML alias bombs (Billion Laughs) and circular YAML anchors safely without OOM", () => {
    const aliasBomb = [
      'a: &a ["x", "x", "x", "x", "x", "x", "x", "x", "x", "x"]',
      "b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]",
      "c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]",
      "d: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]",
      "e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]",
      "f: &f [*e, *e, *e, *e, *e, *e, *e, *e, *e, *e]",
      "g: [*f, *f, *f, *f, *f, *f, *f, *f, *f, *f]",
    ].join("\n")

    const bombRes = parseGraphInput(aliasBomb, "yaml")
    expect(bombRes.ok).toBe(false)
    if (!bombRes.ok) {
      expect(bombRes.code).toBe("expansionTooLarge")
    }

    const circularYaml = "node: &self\n  child: *self\n"
    const cycleRes = parseGraphInput(circularYaml, "yaml")
    expect(cycleRes.ok).toBe(false)
    if (!cycleRes.ok) {
      expect(cycleRes.code).toBe("invalidYaml")
      expect(cycleRes.message.toLowerCase()).toContain("circular")
    }
  })

  it("respects filename hint during format detection and reports line/column on syntax errors", () => {
    expect(detectGraphFormat("foo: bar", "config.yml")).toBe("yaml")
    expect(detectGraphFormat("<root />", "manifest.xml")).toBe("xml")
    expect(detectGraphFormat('{"a": 1}', "data.json")).toBe("json")

    const badJson = parseGraphInput('{\n  "a": 1,\n  "b": [1, 2\n}', "json")
    expect(badJson.ok).toBe(false)
    if (!badJson.ok) {
      expect(badJson.code).toBe("invalidJson")
      expect(badJson.location).not.toBeNull()
      expect(badJson.location!.line).toBeGreaterThanOrEqual(3)
    }

    const badYaml = parseGraphInput("a:\n  b: [1, 2\nc: 3", "yaml")
    expect(badYaml.ok).toBe(false)
    if (!badYaml.ok) {
      expect(badYaml.code).toBe("invalidYaml")
      expect(badYaml.location).not.toBeNull()
      expect(badYaml.location!.line).toBeGreaterThanOrEqual(2)
    }

    const badXml = parseGraphInput("<root>\n  <child>unclosed\n</root>", "xml")
    expect(badXml.ok).toBe(false)
    if (!badXml.ok) {
      expect(badXml.code).toBe("invalidXml")
      expect(badXml.location).not.toBeNull()
      expect(badXml.location!.line).toBeGreaterThanOrEqual(2)
    }
  })

  it("enforces empty input and 2 MB byte size limit", () => {
    const emptyRes = parseGraphInput("   \n\t  ", "auto")
    expect(emptyRes.ok).toBe(false)
    if (!emptyRes.ok) expect(emptyRes.code).toBe("emptyInput")

    const oversized = parseGraphInput(`"${"a".repeat(2048)}"`, "json", { maxInputBytes: 512 })
    expect(oversized.ok).toBe(false)
    if (!oversized.ok) expect(oversized.code).toBe("inputTooLarge")
  })
})

describe("json-graph-tools: JSONPath & RFC 6901 JSON Pointer", () => {
  it("formats standard JSONPath and RFC 6901 JSON Pointer for special characters", () => {
    expect(
      formatJsonPath([
        { key: "a.b", isArrayIndex: false },
        { key: "0", isArrayIndex: true },
      ]),
    ).toBe("$['a.b'][0]")

    expect(appendJsonPath("$", "simple_key", false)).toBe("$.simple_key")
    expect(appendJsonPath("$", "has space", false)).toBe("$['has space']")
    expect(appendJsonPath("$", "it's\\quoted", false)).toBe("$['it\\'s\\\\quoted']")
    expect(appendJsonPath("$", "", false)).toBe("$['']")
    expect(appendJsonPath("$", "123", false)).toBe("$['123']")

    expect(formatJsonPointer([])).toBe("")
    expect(formatJsonPointer([""])).toBe("/")
    expect(formatJsonPointer(["a.b", "0"])).toBe("/a.b/0")
    expect(formatJsonPointer(["a~b", "c/d", "e~0/1"])).toBe("/a~0b/c~1d/e~00~11")
    expect(appendJsonPointer("/meta", "rate/limit~window")).toBe("/meta/rate~1limit~0window")
  })

  it("attaches exact JSONPath and JSON Pointer to graph nodes and scalar rows", () => {
    const data = {
      "a.b": [{ "rate/limit~1": "ok", "hello world": 42 }],
    }
    const model = buildJsonGraphModel(data)
    const itemNode = model.nodesById.get("/a.b/0")
    expect(itemNode).toBeDefined()
    expect(itemNode!.jsonPath).toBe("$['a.b'][0]")
    expect(itemNode!.jsonPointer).toBe("/a.b/0")

    const rateRow = itemNode!.rows.find((r) => r.key === "rate/limit~1")
    expect(rateRow).toBeDefined()
    expect(rateRow!.jsonPath).toBe("$['a.b'][0]['rate/limit~1']")
    expect(rateRow!.jsonPointer).toBe("/a.b/0/rate~1limit~01")

    const spaceRow = itemNode!.rows.find((r) => r.key === "hello world")
    expect(spaceRow!.jsonPath).toBe("$['a.b'][0]['hello world']")
    expect(spaceRow!.jsonPointer).toBe("/a.b/0/hello world")
  })
})

describe("json-graph-tools: layout, folding, budget, search & SVG export", () => {
  it("produces zero-overlap LR and TB layouts with monotonic depth progression", () => {
    const parsed = parseGraphInput(GRAPH_SAMPLE_PRESETS["api-json"].content, "json")
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const model = buildJsonGraphModel(parsed.value)
    const lr = layoutVisibleJsonGraph(model, new Set(), "LR")
    const tb = layoutVisibleJsonGraph(model, new Set(), "TB")

    expect(lr.nodes.length).toBe(model.totalNodes)
    expect(tb.nodes.length).toBe(model.totalNodes)
    assertNoOverlap(lr.nodes)
    assertNoOverlap(tb.nodes)

    for (const edge of lr.edges) {
      const src = lr.nodesById.get(edge.source)!
      const dst = lr.nodesById.get(edge.target)!
      expect(dst.x).toBeGreaterThan(src.x + src.width)
    }

    for (const edge of tb.edges) {
      const src = tb.nodesById.get(edge.source)!
      const dst = tb.nodesById.get(edge.target)!
      expect(dst.y).toBeGreaterThan(src.y + src.height)
    }
  })

  it("folds subtrees accurately and counts hidden descendants", () => {
    const parsed = parseGraphInput(GRAPH_SAMPLE_PRESETS["api-json"].content, "json")
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const model = buildJsonGraphModel(parsed.value)
    const ordersNode = model.nodesById.get("/orders")!
    expect(ordersNode.descendantNodeCount).toBeGreaterThan(0)

    const collapsed = layoutVisibleJsonGraph(model, new Set(["/orders"]), "LR")
    expect(collapsed.visibleNodeCount).toBe(model.totalNodes - ordersNode.descendantNodeCount)
    const ordersLaidOut = collapsed.nodesById.get("/orders")!
    expect(ordersLaidOut.isCollapsed).toBe(true)
    expect(ordersLaidOut.collapsedHiddenCount).toBe(ordersNode.descendantNodeCount)

    const depth1Collapsed = computeDepthCollapsedIds(model, 1)
    const depth1Layout = layoutVisibleJsonGraph(model, depth1Collapsed, "LR")
    for (const item of depth1Layout.nodes) {
      expect(item.node.depth).toBeLessThanOrEqual(1)
    }
  })

  it("auto-folds deep branches when exceeding 1,200-node defensive budget", () => {
    // 1 root + 40 groups + 40 * 35 leaves = 1,441 structural nodes (> 1,200)
    const bigData: Record<string, Array<{ id: number; label: string }>> = {}
    for (let g = 0; g < 40; g += 1) {
      const arr: Array<{ id: number; label: string }> = []
      for (let i = 0; i < 35; i += 1) {
        arr.push({ id: i, label: `item-${g}-${i}` })
      }
      bigData[`group_${g}`] = arr
    }

    const model = buildJsonGraphModel(bigData)
    expect(model.totalNodes).toBe(1 + 40 + 40 * 35)

    const initial = computeInitialCollapsedIds(model, JSON_GRAPH_LIMITS.maxVisibleNodes)
    expect(initial.autoCollapsed).toBe(true)
    expect(initial.collapsedIds.size).toBeGreaterThan(0)

    const initialLayout = layoutVisibleJsonGraph(model, initial.collapsedIds, "LR")
    expect(initialLayout.visibleNodeCount).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxVisibleNodes)

    // Even if user requests expanding everything, hard cap still guards DOM node count.
    const forcedExpand = layoutVisibleJsonGraph(model, new Set(), "LR")
    expect(forcedExpand.visibleNodeCount).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxVisibleNodes)
    expect(forcedExpand.budgetExceeded).toBe(true)
    expect(forcedExpand.hiddenByBudgetCount).toBeGreaterThan(0)

    // On-demand branch expansion for auto-collapsed /group_39 folds an unrelated sibling
    // so /group_39 and all 35 children become visible within the 1,200 budget.
    const expanded39Collapsed = ensureNodesExpandedWithinBudget(
      model,
      initial.collapsedIds,
      ["/group_39"],
      JSON_GRAPH_LIMITS.maxVisibleNodes,
    )
    const expanded39Layout = layoutVisibleJsonGraph(model, expanded39Collapsed, "LR")
    expect(expanded39Layout.visibleNodeCount).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxVisibleNodes)
    expect(expanded39Layout.nodesById.get("/group_39")?.isCollapsed).toBe(false)
    expect(expanded39Layout.nodesById.has("/group_39/10")).toBe(true)

    // Revealing a search target (/group_39/10) from a budget-collapsed layout also succeeds.
    const effectiveFromForced = new Set(
      forcedExpand.nodes.filter((item) => item.isCollapsed).map((item) => item.node.id),
    )
    const revealCollapsed = ensureNodesExpandedWithinBudget(
      model,
      effectiveFromForced,
      getAncestorIds(model, "/group_39/10"),
      JSON_GRAPH_LIMITS.maxVisibleNodes,
    )
    const revealLayout = layoutVisibleJsonGraph(model, revealCollapsed, "LR")
    expect(revealLayout.visibleNodeCount).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxVisibleNodes)
    expect(revealLayout.nodesById.has("/group_39/10")).toBe(true)
  })

  it("searches keys, scalar values, paths, and overflow rows (>40 fields)", () => {
    const wideObj: Record<string, string | number> = {}
    for (let i = 0; i < 55; i += 1) {
      wideObj[`field_${i}`] = i === 50 ? "needle-secret-value" : `val-${i}`
    }
    const model = buildJsonGraphModel({ container: wideObj })
    const containerNode = model.nodesById.get("/container")!
    expect(containerNode.hiddenRowCount).toBe(15)

    const overflowHits = searchJsonGraph(model, "needle-secret-value")
    expect(overflowHits).toHaveLength(1)
    expect(overflowHits[0].nodeId).toBe("/container")
    expect(overflowHits[0].matchedHiddenRow).toBe(true)

    const pathHits = searchJsonGraph(model, "$.container")
    expect(pathHits.some((h) => h.nodeId === "/container" && h.matchedPath)).toBe(true)
  })

  it("exports deterministic, XML-escaped vector SVG and safe PNG export plans", () => {
    const model = buildJsonGraphModel({
      "tag<script>&\"'": "a < b & 'c'\u0007",
      nested: { child: { ok: true } },
    })
    const laidOut = layoutVisibleJsonGraph(model, new Set(["/nested"]), "LR")
    const svg1 = exportGraphToSvg(laidOut, DEFAULT_GRAPH_SVG_THEME)
    const svg2 = exportGraphToSvg(laidOut, DEFAULT_GRAPH_SVG_THEME)

    expect(svg1).toBe(svg2)
    expect(svg1).toContain('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(svg1).toContain('<g id="edges">')
    expect(svg1).toContain('<g id="nodes">')
    expect(svg1).toContain("&lt;script&gt;&amp;&quot;&apos;")
    expect(svg1).not.toContain("<script>")
    expect(svg1).not.toContain("\u0007")
    expect(svg1).toContain("+1")

    const normalPlan = planPngExportDimensions(800, 600, 2)
    expect(normalPlan).toEqual({ width: 1600, height: 1200, effectiveScale: 2, downscaled: false })

    const hugePlan = planPngExportDimensions(10_000, 10_000, 2)
    expect(hugePlan.downscaled).toBe(true)
    expect(hugePlan.width).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxExportDimension)
    expect(hugePlan.height).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxExportDimension)
    expect(hugePlan.width * hugePlan.height).toBeLessThanOrEqual(JSON_GRAPH_LIMITS.maxExportPixels)
  })
})
