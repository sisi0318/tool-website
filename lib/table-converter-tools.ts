import Papa from "papaparse"
import type * as XLSX from "xlsx"
import { FILE_SIZE_LIMITS } from "./file-limits"

export const TABLE_CONVERTER_LIMITS = {
  maxInputBytes: FILE_SIZE_LIMITS.officeDocument, // 50 MB
  maxInputChars: 8 * 1024 * 1024, // 8M chars
  maxRows: 50_000,
  maxColumns: 500,
  maxCells: 1_000_000,
  maxCellChars: 32_767,
  maxTotalTextChars: 20_000_000,
  maxSheets: 100,
  /** Threshold above which text exports offload to the Web Worker */
  workerTextExportCellThreshold: 2_500,
  workerTimeoutMs: 60_000,
} as const

export const TABLE_CONVERTER_WORKER_ERROR_PREFIX = "TBLCONV_ERR:"

export type TableConverterErrorCode =
  | "emptyInput"
  | "emptyFile"
  | "inputTooLarge"
  | "invalidTextEncoding"
  | "invalidFormat"
  | "invalidHtmlTable"
  | "invalidMarkdownTable"
  | "invalidJsonTable"
  | "invalidSpreadsheet"
  | "emptyWorkbook"
  | "rowLimit"
  | "columnLimit"
  | "cellLimit"
  | "cellCharLimit"
  | "totalTextLimit"
  | "cancelled"
  | "timeout"
  | "workerFailed"

export class TableConverterError extends Error {
  constructor(
    public readonly code: TableConverterErrorCode,
    public readonly detail = "",
  ) {
    super([code, detail].filter(Boolean).join(": "))
    this.name = "TableConverterError"
  }
}

export type ColumnAlignment = "left" | "center" | "right"

export type TableInputFormat =
  | "auto"
  | "html"
  | "tsv"
  | "csv"
  | "markdown"
  | "json"
  | "jsonl"

export type DetectedTableFormat = Exclude<TableInputFormat, "auto"> | "xlsx"

export type TableExportFormat =
  | "markdown"
  | "latex"
  | "sql"
  | "html"
  | "csv"
  | "tsv"
  | "json"
  | "jsonl"
  | "xlsx"

export type LatexStyle = "booktabs" | "tabular"
export type SqlDialect = "mysql" | "postgresql" | "sqlite"
export type SqlColumnType = "INT" | "REAL" | "BOOLEAN" | "TEXT"
export type JsonShape = "auto" | "objects" | "arrays"

export interface TableGridData {
  rows: string[][]
  alignments: ColumnAlignment[]
  hasHeader: boolean
  detectedFormat?: DetectedTableFormat
}

export interface ParsedTableResult extends TableGridData {
  suggestedHasHeader: boolean
}

export interface ParsedWorkbookSheet {
  name: string
  rows: string[][]
  columnCount: number
}

export interface TableExportOptions {
  /** Markdown: pad columns to equal display width */
  markdownPrettyAlign?: boolean
  /** LaTeX: booktabs (\toprule/\midrule/\bottomrule) or standard tabular */
  latexStyle?: LatexStyle
  /** LaTeX: wrap tabular inside \begin{table}[htbp] ... \end{table} */
  latexWrapTable?: boolean
  /** LaTeX: include vertical & horizontal borders in standard tabular mode */
  latexBorders?: boolean
  /** SQL: target SQL dialect */
  sqlDialect?: SqlDialect
  /** SQL: custom table name */
  sqlTableName?: string
  /** SQL: include CREATE TABLE statement */
  sqlIncludeCreateTable?: boolean
  /** SQL: include INSERT INTO statements */
  sqlIncludeInsert?: boolean
  /** SQL: treat empty string cells as NULL */
  sqlEmptyAsNull?: boolean
  /** HTML: emit align="left|center|right" attributes on th/td */
  htmlIncludeAlignment?: boolean
  /** CSV/TSV: prefix '= + - @' cells with apostrophe to neutralize Excel formula injection */
  csvEscapeFormulas?: boolean
  /** CSV/TSV: prepend UTF-8 BOM (\ufeff) */
  csvIncludeBom?: boolean
  /** JSON/JSONL: shape selection */
  jsonShape?: JsonShape
  /** JSON/JSONL/XLSX: infer finite numbers and booleans */
  inferTypes?: boolean
  /** JSON: 2-space pretty indentation */
  jsonPretty?: boolean
  /** XLSX: worksheet name */
  xlsxSheetName?: string
}

export const TABLE_SAMPLE_TSV = [
  "ID\t产品名称\tCategory\t单价 (USD)\t库存\t上架状态\t备注",
  "001\t云雾抹茶粉\tBeverage\t24.5\t120\ttrue\t热销 | 含礼盒",
  "002\t机械键盘 Pro\tHardware\t129\t35\ttrue\t100% 铝合金 & PBT",
  "003\tUSB-C 扩展坞\tAccessory\t49.99\t0\tfalse\t补货中_待审核",
  "004\t降噪耳机 S2\tAudio\t199\t18\ttrue\t支持多设备切换",
].join("\n")

export const TABLE_SAMPLE_HTML = `<table>
  <thead>
    <tr>
      <th align="left">服务名称</th>
      <th align="center">状态</th>
      <th align="right">P95 延迟 (ms)</th>
      <th align="right">可用率</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Auth Gateway</td>
      <td align="center">Healthy</td>
      <td align="right">18.4</td>
      <td align="right">99.99%</td>
    </tr>
    <tr>
      <td>Billing Worker</td>
      <td align="center">Degraded</td>
      <td align="right">142.0</td>
      <td align="right">99.45%</td>
    </tr>
    <tr>
      <td>Search Index</td>
      <td align="center">Healthy</td>
      <td align="right">24.8</td>
      <td align="right">99.98%</td>
    </tr>
  </tbody>
</table>`

export const TABLE_SAMPLE_MARKDOWN = `| 指标 | 说明 | 目标值 | 达成 |
| :--- | :--- | ---: | :---: |
| LCP | 最大内容绘制 | 1200 | true |
| CLS | 累计布局偏移 | 0.05 | true |
| INP | 交互响应延迟 | 150 | false |`

export const TABLE_SAMPLE_JSON = JSON.stringify(
  [
    { id: "001", name: "Alpha", score: 98.5, active: true },
    { id: "002", name: "Beta", score: 87, active: false },
    { id: "003", name: "Gamma", score: 92.25, active: true },
  ],
  null,
  2,
)

/** Returns visual display width of a Unicode code point (CJK/Fullwidth/Emoji = 2). */
export function codePointDisplayWidth(cp: number): number {
  if (
    cp <= 0x1f ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0xfeff
  ) {
    return 0
  }

  if (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x303e) ||
      (cp >= 0x3040 && cp <= 0x3247) ||
      (cp >= 0x3250 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4cf) ||
      (cp >= 0xa960 && cp <= 0xa97f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1b000 && cp <= 0x1b001) ||
      (cp >= 0x1f200 && cp <= 0x1f251) ||
      (cp >= 0x1f300 && cp <= 0x1f9ff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  ) {
    return 2
  }

  return 1
}

export function displayWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) width += codePointDisplayWidth(cp)
  }
  return width
}

/** Validates row/column/cell/character budgets to prevent OOM and browser stalls. */
export function validateGridBounds(rows: string[][]): void {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TableConverterError("emptyInput")
  }
  if (rows.length > TABLE_CONVERTER_LIMITS.maxRows) {
    throw new TableConverterError("rowLimit", `${rows.length} > ${TABLE_CONVERTER_LIMITS.maxRows}`)
  }

  let maxCols = 0
  let totalChars = 0

  for (const row of rows) {
    if (!Array.isArray(row)) {
      throw new TableConverterError("invalidFormat")
    }
    if (row.length > maxCols) maxCols = row.length
    if (maxCols > TABLE_CONVERTER_LIMITS.maxColumns) {
      throw new TableConverterError("columnLimit", `${maxCols} > ${TABLE_CONVERTER_LIMITS.maxColumns}`)
    }
    for (const cell of row) {
      const str = typeof cell === "string" ? cell : String(cell ?? "")
      if (str.length > TABLE_CONVERTER_LIMITS.maxCellChars) {
        throw new TableConverterError("cellCharLimit")
      }
      totalChars += str.length
      if (totalChars > TABLE_CONVERTER_LIMITS.maxTotalTextChars) {
        throw new TableConverterError("totalTextLimit")
      }
    }
  }

  if (maxCols === 0) {
    throw new TableConverterError("emptyInput")
  }
  if (rows.length * maxCols > TABLE_CONVERTER_LIMITS.maxCells) {
    throw new TableConverterError(
      "cellLimit",
      `${rows.length * maxCols} > ${TABLE_CONVERTER_LIMITS.maxCells}`,
    )
  }
}

/** Pads ragged rows to uniform rectangle and normalizes alignments to columnCount. */
export function normalizeGrid(
  rawRows: string[][],
  alignments?: ColumnAlignment[],
  hasHeader = true,
  detectedFormat?: DetectedTableFormat,
): TableGridData {
  validateGridBounds(rawRows)
  let colCount = 0
  for (const row of rawRows) {
    if (row.length > colCount) colCount = row.length
  }
  if (colCount === 0) {
    throw new TableConverterError("emptyInput")
  }

  const rows = rawRows.map((row) => {
    const normalized = new Array<string>(colCount)
    for (let c = 0; c < colCount; c += 1) {
      const value = row[c]
      normalized[c] = value === undefined || value === null ? "" : String(value)
    }
    return normalized
  })

  const nextAlignments: ColumnAlignment[] = Array.from({ length: colCount }, (_, idx) => {
    const a = alignments?.[idx]
    return a === "center" || a === "right" ? a : "left"
  })

  return {
    rows,
    alignments: nextAlignments,
    hasHeader,
    ...(detectedFormat ? { detectedFormat } : {}),
  }
}

export function columnLetters(index: number): string {
  let name = ""
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  }
  return name
}

/** Decodes raw UTF-8 / UTF-16 file bytes with strict error reporting on binary garbage. */
export function decodeTableTextBytes(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    throw new TableConverterError("emptyFile")
  }
  if (bytes.byteLength > TABLE_CONVERTER_LIMITS.maxInputBytes) {
    throw new TableConverterError("inputTooLarge")
  }

  let text: string
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes.subarray(2))
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      // Swap UTF-16BE pairs into LE for environments without native utf-16be decoder support
      const swapped = new Uint8Array(bytes.length - 2)
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        swapped[i - 2] = bytes[i + 1]
        swapped[i - 1] = bytes[i]
      }
      if ((bytes.length - 2) % 2 !== 0) {
        throw new TableConverterError("invalidTextEncoding")
      }
      text = new TextDecoder("utf-16le", { fatal: true }).decode(swapped)
    } else {
      const start =
        bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start))
    }
  } catch (cause) {
    if (cause instanceof TableConverterError) throw cause
    throw new TableConverterError("invalidTextEncoding")
  }

  if (text.includes("\0")) {
    throw new TableConverterError("invalidTextEncoding")
  }
  if (text.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }
  return text
}

// ============================================================================
// HTML Table Parser (DOMParser + Worker/Node fallback)
// ============================================================================

function parseAlignmentHint(alignAttr: string | null, styleAttr: string | null): ColumnAlignment | undefined {
  const align = alignAttr?.trim().toLowerCase()
  if (align === "center" || align === "right" || align === "left") return align
  if (styleAttr) {
    const match = styleAttr.match(/text-align\s*:\s*(left|center|right)\b/i)
    if (match) return match[1].toLowerCase() as ColumnAlignment
  }
  return undefined
}

const HTML_BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "section",
  "article",
  "tr",
])

function extractDomCellText(cell: Element): string {
  const parts: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push((node.textContent ?? "").replace(/\u00a0/g, " "))
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (tag === "script" || tag === "style" || tag === "noscript") return
    if (tag === "br") {
      parts.push("\n")
      return
    }
    const isBlock = HTML_BLOCK_TAGS.has(tag)
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
      parts.push("\n")
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child)
    }
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
      parts.push("\n")
    }
  }

  for (const child of Array.from(cell.childNodes)) {
    walk(child)
  }

  return parts
    .join("")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201a",
  ldquo: "\u201c",
  rdquo: "\u201d",
  bdquo: "\u201e",
  bull: "\u2022",
  middot: "\u00b7",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  yen: "\u00a5",
  euro: "\u20ac",
  pound: "\u00a3",
  cent: "\u00a2",
  curren: "\u00a4",
  sect: "\u00a7",
  para: "\u00b6",
  deg: "\u00b0",
  plusmn: "\u00b1",
  times: "\u00d7",
  divide: "\u00f7",
  frac12: "\u00bd",
  frac14: "\u00bc",
  frac34: "\u00be",
  permil: "\u2030",
  laquo: "\u00ab",
  raquo: "\u00bb",
  lsaquo: "\u2039",
  rsaquo: "\u203a",
  larr: "\u2190",
  rarr: "\u2192",
  uarr: "\u2191",
  darr: "\u2193",
  harr: "\u2194",
  le: "\u2264",
  ge: "\u2265",
  ne: "\u2260",
  asymp: "\u2248",
  equiv: "\u2261",
  infin: "\u221e",
  minus: "\u2212",
  micro: "\u00b5",
  alpha: "\u03b1",
  beta: "\u03b2",
  gamma: "\u03b3",
  delta: "\u03b4",
  pi: "\u03c0",
  sigma: "\u03c3",
  omega: "\u03c9",
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (full, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower === "#39") return "'"
    if (lower in NAMED_HTML_ENTITIES) return NAMED_HTML_ENTITIES[lower]
    if (lower.startsWith("#x")) {
      const cp = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    if (lower.startsWith("#")) {
      const cp = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    return full
  })
}

function stripCfHtmlPreamble(input: string): string {
  return input.replace(
    /^(?:(?:Version|StartHTML|EndHTML|StartFragment|EndFragment|StartSelection|EndSelection|SourceURL):[^\r\n]*\r?\n)+/i,
    "",
  )
}

export function looksLikeHtmlTableInput(input: string): boolean {
  const stripped = stripCfHtmlPreamble(input.trim().replace(/^\ufeff/, ""))
    .replace(/^(?:\s*<!--[\s\S]*?-->\s*)+/, "")
    .trim()
  if (!stripped) return false
  const hasTableMarkup =
    /<table\b/i.test(stripped) ||
    (/<tr\b/i.test(stripped) && /<t[dh]\b/i.test(stripped))
  if (!hasTableMarkup) return false
  if (/^<[a-z!]/i.test(stripped)) return true
  if (stripped.startsWith("{") || stripped.startsWith("[")) return false
  if (isLikelyMarkdownTable(stripped)) return false
  // Avoid hijacking CSV/TSV files that merely mention <table> inside quoted text cells
  if (/^[^\n<]*[,;\t][^\n<]*\r?\n/.test(stripped)) return false
  return /<table\b[^>]*>[\s\S]*?<tr\b[^>]*>[\s\S]*?<t[dh]\b/i.test(stripped)
}

function stripAndDecodeHtmlFragment(fragment: string): string {
  const withoutScripts = fragment
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<(?:p|div|li|h[1-6]|blockquote|pre)\b[^>]*>/gi, "\n")
  const textOnly = withBreaks.replace(/<[^>]+>/g, "")
  return decodeHtmlEntities(textOnly)
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

interface ExtractedRawHtmlCell {
  text: string
  colspan: number
  rowspan: number
  align?: ColumnAlignment
  isHeaderCell: boolean
}

function parseSpanCount(raw: string | null | undefined, maxLimit: number): number {
  if (!raw) return 1
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  if (parsed > maxLimit) {
    throw new TableConverterError(
      maxLimit === TABLE_CONVERTER_LIMITS.maxColumns ? "columnLimit" : "rowLimit",
    )
  }
  return parsed
}

function flattenHtmlCellMatrix(
  rawRows: ExtractedRawHtmlCell[][],
  hasThead: boolean,
): ParsedTableResult {
  if (rawRows.length === 0) {
    throw new TableConverterError("invalidHtmlTable")
  }

  const grid: string[][] = []
  const occupied: boolean[][] = []
  const alignments: Array<ColumnAlignment | undefined> = []

  const ensureRow = (r: number) => {
    if (r >= TABLE_CONVERTER_LIMITS.maxRows) {
      throw new TableConverterError("rowLimit")
    }
    while (grid.length <= r) {
      grid.push([])
      occupied.push([])
    }
  }

  for (let r = 0; r < rawRows.length; r += 1) {
    ensureRow(r)
    let c = 0
    for (const cell of rawRows[r]) {
      while (occupied[r][c]) c += 1
      if (c + cell.colspan > TABLE_CONVERTER_LIMITS.maxColumns) {
        throw new TableConverterError("columnLimit")
      }
      if (r + cell.rowspan > TABLE_CONVERTER_LIMITS.maxRows) {
        throw new TableConverterError("rowLimit")
      }

      if (cell.align && alignments[c] === undefined) {
        alignments[c] = cell.align
      }

      for (let dr = 0; dr < cell.rowspan; dr += 1) {
        ensureRow(r + dr)
        for (let dc = 0; dc < cell.colspan; dc += 1) {
          occupied[r + dr][c + dc] = true
          grid[r + dr][c + dc] = dr === 0 && dc === 0 ? cell.text : ""
        }
      }
      c += cell.colspan
    }
  }

  const firstRowHasTh = rawRows[0]?.some((cell) => cell.isHeaderCell) ?? false
  const suggestedHasHeader = hasThead || firstRowHasTh || grid.length > 1
  const normalized = normalizeGrid(
    grid,
    alignments.map((a) => a ?? "left"),
    suggestedHasHeader,
    "html",
  )
  return { ...normalized, suggestedHasHeader }
}

function buildRawHtmlCell(
  tagName: "td" | "th",
  attrs: string,
  body: string,
): ExtractedRawHtmlCell {
  const colspanMatch = attrs.match(/\bcolspan\s*=\s*(?:"([^"]*)"|'([^']*)'|(\d+))/i)
  const rowspanMatch = attrs.match(/\browspan\s*=\s*(?:"([^"]*)"|'([^']*)'|(\d+))/i)
  const alignMatch = attrs.match(/\balign\s*=\s*(?:"([^"]*)"|'([^']*)'|([a-z]+))/i)
  const styleMatch = attrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i)

  return {
    text: stripAndDecodeHtmlFragment(body),
    colspan: parseSpanCount(
      colspanMatch?.[1] ?? colspanMatch?.[2] ?? colspanMatch?.[3],
      TABLE_CONVERTER_LIMITS.maxColumns,
    ),
    rowspan: parseSpanCount(
      rowspanMatch?.[1] ?? rowspanMatch?.[2] ?? rowspanMatch?.[3],
      TABLE_CONVERTER_LIMITS.maxRows,
    ),
    align: parseAlignmentHint(
      alignMatch?.[1] ?? alignMatch?.[2] ?? alignMatch?.[3] ?? null,
      styleMatch?.[1] ?? styleMatch?.[2] ?? null,
    ),
    isHeaderCell: tagName === "th",
  }
}

function parseHtmlTableFallback(html: string): ParsedTableResult {
  const sanitized = stripCfHtmlPreamble(html)
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")

  const hasOuterTable = /<table\b/i.test(sanitized)
  const source = hasOuterTable
    ? sanitized
    : /<tr\b/i.test(sanitized)
      ? `<table>${sanitized}</table>`
      : ""
  if (!source) {
    throw new TableConverterError("invalidHtmlTable")
  }

  const theadRows: ExtractedRawHtmlCell[][] = []
  const bodyRows: ExtractedRawHtmlCell[][] = []
  const tfootRows: ExtractedRawHtmlCell[][] = []

  let tableDepth = 0
  let seenFirstTable = false
  let hasThead = false
  let section: "thead" | "tbody" | "tfoot" = "tbody"
  let currentRow: ExtractedRawHtmlCell[] | null = null
  let currentRowSection: "thead" | "tbody" | "tfoot" = "tbody"
  let currentCell: {
    tagName: "td" | "th"
    attrs: string
    bodyStart: number
  } | null = null

  const flushCell = (endIdx: number) => {
    if (!currentCell) return
    if (!currentRow) {
      currentRow = []
      currentRowSection = section
    }
    const body = source.slice(currentCell.bodyStart, endIdx)
    currentRow.push(buildRawHtmlCell(currentCell.tagName, currentCell.attrs, body))
    currentCell = null
  }

  const flushRow = (endIdx: number) => {
    flushCell(endIdx)
    if (!currentRow || currentRow.length === 0) {
      currentRow = null
      return
    }
    const totalRows = theadRows.length + bodyRows.length + tfootRows.length
    if (totalRows >= TABLE_CONVERTER_LIMITS.maxRows) {
      throw new TableConverterError("rowLimit")
    }
    if (currentRowSection === "thead") theadRows.push(currentRow)
    else if (currentRowSection === "tfoot") tfootRows.push(currentRow)
    else bodyRows.push(currentRow)
    currentRow = null
  }

  const tagRegex = /<(\/?)([a-z][a-z0-9:-]*)\b([^>]*)>/gi
  let match: RegExpExecArray | null

  while ((match = tagRegex.exec(source)) !== null) {
    const isClosing = match[1] === "/"
    const tag = match[2].toLowerCase()
    const attrs = match[3]
    const tagStart = match.index
    const tagEnd = tagStart + match[0].length

    if (tag === "table") {
      if (!isClosing) {
        if (!seenFirstTable) {
          seenFirstTable = true
          tableDepth = 1
        } else {
          tableDepth += 1
        }
      } else if (tableDepth > 0) {
        if (tableDepth === 1) {
          flushRow(tagStart)
          tableDepth = 0
          break
        }
        tableDepth -= 1
      }
      continue
    }

    if (tableDepth !== 1) continue

    if (tag === "thead") {
      if (!isClosing) {
        flushRow(tagStart)
        hasThead = true
        section = "thead"
      } else {
        flushRow(tagStart)
        section = "tbody"
      }
    } else if (tag === "tfoot") {
      if (!isClosing) {
        flushRow(tagStart)
        section = "tfoot"
      } else {
        flushRow(tagStart)
        section = "tbody"
      }
    } else if (tag === "tbody") {
      flushRow(tagStart)
      section = "tbody"
    } else if (tag === "tr") {
      if (!isClosing) {
        flushRow(tagStart)
        currentRow = []
        currentRowSection = section
      } else {
        flushRow(tagStart)
      }
    } else if (tag === "td" || tag === "th") {
      if (!isClosing) {
        flushCell(tagStart)
        if (!currentRow) {
          currentRow = []
          currentRowSection = section
        }
        currentCell = { tagName: tag, attrs, bodyStart: tagEnd }
      } else if (currentCell && currentCell.tagName === tag) {
        flushCell(tagStart)
      }
    }
  }

  if (tableDepth === 1) {
    flushRow(source.length)
  }

  return flattenHtmlCellMatrix([...theadRows, ...bodyRows, ...tfootRows], hasThead)
}

/**
 * Parses HTML `<table>` markup (including Excel / Feishu / Notion clipboard fragments).
 * Uses browser `DOMParser` when present and falls back to structural parsing in Workers/Node.
 */
export function parseHtmlTable(html: string): ParsedTableResult {
  const trimmed = stripCfHtmlPreamble(html.trim().replace(/^\ufeff/, "")).trim()
  if (!trimmed) throw new TableConverterError("emptyInput")
  if (trimmed.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  if (typeof DOMParser === "undefined") {
    return parseHtmlTableFallback(trimmed)
  }

  const doc = new DOMParser().parseFromString(trimmed, "text/html")
  const tables = Array.from(doc.querySelectorAll("table"))
  const targetTable =
    tables.find((table) => table.querySelector("tr")) ?? tables[0] ?? null

  if (!targetTable) {
    // Support pasting bare <tr>...</tr> snippet copied from a DOM inspector
    if (/<tr\b/i.test(trimmed)) {
      return parseHtmlTableFallback(`<table>${trimmed}</table>`)
    }
    throw new TableConverterError("invalidHtmlTable")
  }

  const ownRows = Array.from(targetTable.querySelectorAll("tr")).filter(
    (tr) => tr.closest("table") === targetTable,
  )
  const theadRows = ownRows.filter((tr) => tr.parentElement?.tagName.toLowerCase() === "thead")
  const tfootRows = ownRows.filter((tr) => tr.parentElement?.tagName.toLowerCase() === "tfoot")
  const bodyRows = ownRows.filter((tr) => {
    const parent = tr.parentElement?.tagName.toLowerCase()
    return parent !== "thead" && parent !== "tfoot"
  })
  const orderedRows = [...theadRows, ...bodyRows, ...tfootRows]

  const rawRows: ExtractedRawHtmlCell[][] = orderedRows
    .map((tr) => {
      const cells = Array.from(tr.children).filter((child) => {
        const tag = child.tagName.toLowerCase()
        return tag === "td" || tag === "th"
      })
      return cells.map((cell) => ({
        text: extractDomCellText(cell),
        colspan: parseSpanCount(cell.getAttribute("colspan"), TABLE_CONVERTER_LIMITS.maxColumns),
        rowspan: parseSpanCount(cell.getAttribute("rowspan"), TABLE_CONVERTER_LIMITS.maxRows),
        align: parseAlignmentHint(cell.getAttribute("align"), cell.getAttribute("style")),
        isHeaderCell: cell.tagName.toLowerCase() === "th",
      }))
    })
    .filter((row) => row.length > 0)

  return flattenHtmlCellMatrix(rawRows, theadRows.length > 0)
}

// ============================================================================
// Markdown Table Parser
// ============================================================================

const MARKDOWN_DIVIDER_CELL_RE = /^:?-{1,}:?$/

function unwrapCodeFence(input: string): string {
  const trimmed = input.trim()
  const match = trimmed.match(/^```[a-z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/i)
  return match ? match[1].trim() : trimmed
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim()
  const cells: string[] = []
  let current = ""
  let endsWithUnescapedPipe = false

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (ch === "\\" && i + 1 < trimmed.length) {
      const next = trimmed[i + 1]
      if (next === "|") {
        current += "|"
        endsWithUnescapedPipe = false
        i += 1
        continue
      }
      if (next === "\\") {
        current += "\\"
        endsWithUnescapedPipe = false
        i += 1
        continue
      }
    }
    if (ch === "|") {
      cells.push(current)
      current = ""
      endsWithUnescapedPipe = true
    } else {
      current += ch
      endsWithUnescapedPipe = false
    }
  }
  cells.push(current)

  if (trimmed.startsWith("|") && cells.length > 1) {
    cells.shift()
  }
  if (endsWithUnescapedPipe && cells.length > 1) {
    cells.pop()
  }

  return cells.map((cell) =>
    cell
      .trim()
      .replace(/<br\s*\/?>/gi, "\n"),
  )
}

function parseMarkdownDividerLine(line: string): ColumnAlignment[] | null {
  if (!line.includes("|") && !/^\s*:?-{3,}:?\s*$/.test(line)) return null
  const cells = splitMarkdownRow(line)
  if (cells.length === 0) return null
  const alignments: ColumnAlignment[] = []
  for (const raw of cells) {
    const cell = raw.trim()
    if (!MARKDOWN_DIVIDER_CELL_RE.test(cell)) return null
    const left = cell.startsWith(":")
    const right = cell.endsWith(":")
    if (left && right) alignments.push("center")
    else if (right) alignments.push("right")
    else alignments.push("left")
  }
  return alignments
}

export function isLikelyMarkdownTable(input: string): boolean {
  const lines = unwrapCodeFence(input)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return false
  return parseMarkdownDividerLine(lines[1]) !== null && lines[0].includes("|")
}

export function parseMarkdownTable(input: string): ParsedTableResult {
  const unwrapped = unwrapCodeFence(input)
  if (!unwrapped) throw new TableConverterError("emptyInput")
  if (unwrapped.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  const lines = unwrapped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length < 2) {
    throw new TableConverterError("invalidMarkdownTable")
  }

  const alignments = parseMarkdownDividerLine(lines[1])
  if (!alignments) {
    throw new TableConverterError("invalidMarkdownTable")
  }

  const headerCells = splitMarkdownRow(lines[0])
  const bodyRows = lines.slice(2).map((line) => splitMarkdownRow(line))
  const allRows = [headerCells, ...bodyRows]
  const normalized = normalizeGrid(allRows, alignments, true, "markdown")
  return { ...normalized, suggestedHasHeader: true }
}

// ============================================================================
// CSV / TSV Delimited Parser
// ============================================================================

function countDelimitersOutsideQuotes(input: string, delimiter: string): number[] {
  const counts: number[] = []
  let count = 0
  let inQuotes = false

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '"') {
      if (inQuotes && input[i + 1] === '"') {
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (!inQuotes && ch === delimiter) {
      count += 1
    } else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && input[i + 1] === "\n") i += 1
      counts.push(count)
      count = 0
      if (counts.length >= 25) break
    }
  }
  if (counts.length < 25 && (count > 0 || input.trim())) {
    counts.push(count)
  }
  return counts
}

export function detectTableDelimiter(input: string): "," | "\t" | ";" | "|" {
  const candidates: Array<"," | "\t" | ";" | "|"> = ["\t", ",", ";", "|"]
  let bestDelimiter: "," | "\t" | ";" | "|" = ","
  let bestScore = -1

  for (const delimiter of candidates) {
    const positiveCounts = countDelimitersOutsideQuotes(input, delimiter).filter((n) => n > 0)
    if (positiveCounts.length === 0) continue

    const freq = new Map<number, number>()
    for (const c of positiveCounts) freq.set(c, (freq.get(c) ?? 0) + 1)
    const [mode, consistentRows] = [...freq.entries()].sort(
      (a, b) => b[1] - a[1] || b[0] - a[0],
    )[0]
    // Slightly favor tabs and commas over pipes when frequencies tie
    const tieBonus = delimiter === "\t" ? 3 : delimiter === "," ? 2 : delimiter === ";" ? 1 : 0
    const score = consistentRows * 100 + mode * 2 + tieBonus
    if (score > bestScore) {
      bestScore = score
      bestDelimiter = delimiter
    }
  }

  return bestDelimiter
}

export function parseDelimitedTable(
  input: string,
  forcedDelimiter?: "," | "\t" | ";" | "|",
): ParsedTableResult {
  const cleaned = input.replace(/^\ufeff/, "")
  if (!cleaned.trim()) throw new TableConverterError("emptyInput")
  if (cleaned.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  const delimiter = forcedDelimiter ?? detectTableDelimiter(cleaned)
  const parsed = Papa.parse<string[]>(cleaned, {
    delimiter,
    header: false,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
  })

  const rawRows = parsed.data
    .filter((row) => Array.isArray(row) && row.length > 0)
    .map((row) => row.map((cell) => (cell === undefined || cell === null ? "" : String(cell))))

  const detectedFormat: DetectedTableFormat = delimiter === "\t" ? "tsv" : "csv"
  const normalized = normalizeGrid(rawRows, undefined, true, detectedFormat)
  return { ...normalized, suggestedHasHeader: true }
}

// ============================================================================
// JSON / JSONL Parser
// ============================================================================

function stringifyJsonCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return JSON.stringify(value)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function convertRecordsToGrid(
  records: Record<string, unknown>[],
  detectedFormat: "json" | "jsonl",
): ParsedTableResult {
  if (records.length === 0) {
    throw new TableConverterError("invalidJsonTable")
  }

  const keys: string[] = []
  const keySet = new Set<string>()
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!keySet.has(key)) {
        keySet.add(key)
        keys.push(key)
        if (keys.length > TABLE_CONVERTER_LIMITS.maxColumns) {
          throw new TableConverterError("columnLimit")
        }
      }
    }
  }

  if (keys.length === 0) {
    throw new TableConverterError("invalidJsonTable")
  }
  if (records.length + 1 > TABLE_CONVERTER_LIMITS.maxRows) {
    throw new TableConverterError("rowLimit")
  }

  const rows: string[][] = [
    keys,
    ...records.map((record) => keys.map((key) => stringifyJsonCell(record[key]))),
  ]
  const normalized = normalizeGrid(rows, undefined, true, detectedFormat)
  return { ...normalized, suggestedHasHeader: true }
}

function convertArraysToGrid(
  matrix: unknown[][],
  detectedFormat: "json" | "jsonl",
): ParsedTableResult {
  if (matrix.length === 0) {
    throw new TableConverterError("invalidJsonTable")
  }
  const firstRowAllStrings =
    matrix.length > 1 &&
    matrix[0].length > 0 &&
    matrix[0].every((cell) => typeof cell === "string")
  const rows = matrix.map((row) => row.map(stringifyJsonCell))
  const normalized = normalizeGrid(rows, undefined, firstRowAllStrings, detectedFormat)
  return { ...normalized, suggestedHasHeader: firstRowAllStrings }
}

export function parseJsonTable(input: string): ParsedTableResult {
  const trimmed = input.trim().replace(/^\ufeff/, "")
  if (!trimmed) throw new TableConverterError("emptyInput")
  if (trimmed.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new TableConverterError("invalidJsonTable")
  }

  // Support { columns: string[], rows: unknown[][] } (e.g. from /tools/sqlite SendToMenu)
  if (
    isPlainRecord(parsed) &&
    Array.isArray(parsed.columns) &&
    Array.isArray(parsed.rows)
  ) {
    const header = parsed.columns.map(stringifyJsonCell)
    const body = parsed.rows.map((row) =>
      Array.isArray(row) ? row.map(stringifyJsonCell) : [stringifyJsonCell(row)],
    )
    const normalized = normalizeGrid([header, ...body], undefined, true, "json")
    return { ...normalized, suggestedHasHeader: true }
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) throw new TableConverterError("invalidJsonTable")
    if (parsed.every(isPlainRecord)) {
      return convertRecordsToGrid(parsed, "json")
    }
    if (parsed.every(Array.isArray)) {
      return convertArraysToGrid(parsed, "json")
    }
  }

  if (isPlainRecord(parsed)) {
    return convertRecordsToGrid([parsed], "json")
  }

  throw new TableConverterError("invalidJsonTable")
}

export function parseJsonlTable(input: string): ParsedTableResult {
  const trimmed = input.trim().replace(/^\ufeff/, "")
  if (!trimmed) throw new TableConverterError("emptyInput")
  if (trimmed.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length === 0) throw new TableConverterError("emptyInput")
  if (lines.length > TABLE_CONVERTER_LIMITS.maxRows) {
    throw new TableConverterError("rowLimit")
  }

  const items: unknown[] = []
  for (const line of lines) {
    try {
      items.push(JSON.parse(line))
    } catch {
      throw new TableConverterError("invalidJsonTable")
    }
  }

  if (items.every(isPlainRecord)) {
    return convertRecordsToGrid(items, "jsonl")
  }
  if (items.every(Array.isArray)) {
    return convertArraysToGrid(items, "jsonl")
  }
  throw new TableConverterError("invalidJsonTable")
}

/**
 * Smart multi-source table parser supporting HTML tables, Markdown tables,
 * JSON arrays/objects, JSONL, TSV, and CSV.
 */
export function parseTableInput(
  input: string,
  format: TableInputFormat = "auto",
): ParsedTableResult {
  const trimmed = input.trim().replace(/^\ufeff/, "")
  if (!trimmed) {
    throw new TableConverterError("emptyInput")
  }
  if (input.length > TABLE_CONVERTER_LIMITS.maxInputChars) {
    throw new TableConverterError("inputTooLarge")
  }

  switch (format) {
    case "html":
      return parseHtmlTable(trimmed)
    case "markdown":
      return parseMarkdownTable(trimmed)
    case "json":
      return parseJsonTable(trimmed)
    case "jsonl":
      return parseJsonlTable(trimmed)
    case "tsv":
      return parseDelimitedTable(input, "\t")
    case "csv":
      return parseDelimitedTable(input)
    case "auto": {
      if (looksLikeHtmlTableInput(trimmed)) {
        return parseHtmlTable(trimmed)
      }
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        try {
          return parseJsonTable(trimmed)
        } catch {
          // Try JSONL when multiple lines start with { or [
          const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0)
          if (lines.length >= 2) {
            try {
              return parseJsonlTable(trimmed)
            } catch {
              // Fall through to delimited/markdown detection
            }
          }
        }
      }
      if (isLikelyMarkdownTable(trimmed)) {
        return parseMarkdownTable(trimmed)
      }
      return parseDelimitedTable(input)
    }
  }
}

// ============================================================================
// Workbook (.xlsx / .xls) Safe Reader & Writer
// ============================================================================

/**
 * Reads all worksheets from an Excel workbook while enforcing strict row/column/cell
 * budgets before materializing dense arrays (guards against sparse `!ref` bombs).
 */
export function readWorkbookTables(
  xlsx: typeof XLSX,
  data: ArrayBuffer,
): ParsedWorkbookSheet[] {
  if (!data || data.byteLength === 0) {
    throw new TableConverterError("emptyFile")
  }
  if (data.byteLength > TABLE_CONVERTER_LIMITS.maxInputBytes) {
    throw new TableConverterError("inputTooLarge")
  }

  let workbook: XLSX.WorkBook
  try {
    workbook = xlsx.read(data, {
      type: "array",
      sheetRows: TABLE_CONVERTER_LIMITS.maxRows + 1,
    })
  } catch {
    throw new TableConverterError("invalidSpreadsheet")
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new TableConverterError("emptyWorkbook")
  }

  const sheets: ParsedWorkbookSheet[] = []
  const targetNames = workbook.SheetNames.slice(0, TABLE_CONVERTER_LIMITS.maxSheets)

  for (const name of targetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet) continue

    let minR = Number.POSITIVE_INFINITY
    let minC = Number.POSITIVE_INFINITY
    let maxR = -1
    let maxC = -1

    for (const key of Object.keys(sheet)) {
      if (key.startsWith("!")) continue
      const cell = sheet[key] as XLSX.CellObject | undefined
      if (!cell || cell.v === undefined || cell.v === null || cell.v === "") continue
      const addr = xlsx.utils.decode_cell(key)
      if (addr.r < minR) minR = addr.r
      if (addr.c < minC) minC = addr.c
      if (addr.r > maxR) maxR = addr.r
      if (addr.c > maxC) maxC = addr.c
    }

    if (maxR < 0 || maxC < 0) {
      sheets.push({ name, rows: [], columnCount: 0 })
      continue
    }

    const rowSpan = maxR - minR + 1
    const colSpan = maxC - minC + 1
    if (rowSpan > TABLE_CONVERTER_LIMITS.maxRows) {
      throw new TableConverterError("rowLimit", `${rowSpan} > ${TABLE_CONVERTER_LIMITS.maxRows}`)
    }
    if (colSpan > TABLE_CONVERTER_LIMITS.maxColumns) {
      throw new TableConverterError("columnLimit", `${colSpan} > ${TABLE_CONVERTER_LIMITS.maxColumns}`)
    }
    if (rowSpan * colSpan > TABLE_CONVERTER_LIMITS.maxCells) {
      throw new TableConverterError(
        "cellLimit",
        `${rowSpan * colSpan} > ${TABLE_CONVERTER_LIMITS.maxCells}`,
      )
    }

    const boundedRange = { s: { r: minR, c: minC }, e: { r: maxR, c: maxC } }
    const raw = xlsx.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      range: boundedRange,
    })

    let totalChars = 0
    const rows = raw.map((row) =>
      Array.from({ length: colSpan }, (_, idx) => {
        const val = row[idx]
        const text = val === undefined || val === null ? "" : String(val)
        if (text.length > TABLE_CONVERTER_LIMITS.maxCellChars) {
          throw new TableConverterError("cellCharLimit")
        }
        totalChars += text.length
        if (totalChars > TABLE_CONVERTER_LIMITS.maxTotalTextChars) {
          throw new TableConverterError("totalTextLimit")
        }
        return text
      }),
    )

    sheets.push({ name, rows, columnCount: colSpan })
  }

  return sheets
}

export function inferTypedValue(text: string, inferTypes: boolean): string | number | boolean {
  if (!inferTypes) return text
  const trimmed = text.trim()
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed) &&
    trimmed.replace(/[-.]/g, "").length <= 15
  ) {
    const num = Number(trimmed)
    if (Number.isFinite(num) && !Object.is(num, -0)) return num
  }
  return text
}

function sanitizeSheetName(name: string | undefined): string {
  const cleaned = (name ?? "")
    .replace(/[:\\/?*[\]]/g, "_")
    .trim()
    .slice(0, 31)
  return cleaned || "Table"
}

export function buildXlsxBytes(
  xlsx: typeof XLSX,
  grid: TableGridData,
  options: { sheetName?: string; inferTypes?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const inferTypes = Boolean(options.inferTypes)

  const cellObjects = normalized.rows.map((row, rowIndex) =>
    row.map((text) => {
      // Keep header row as explicit text when hasHeader is true
      const typed =
        normalized.hasHeader && rowIndex === 0
          ? text
          : inferTypedValue(text, inferTypes)
      if (typeof typed === "number") {
        return { t: "n", v: typed, z: "0.###############" }
      }
      if (typeof typed === "boolean") {
        return { t: "b", v: typed }
      }
      // Explicit string type 's' ensures '=...' text is never evaluated as a spreadsheet formula
      return { t: "s", v: typed, z: "@" }
    }),
  )

  const sheet = xlsx.utils.aoa_to_sheet(cellObjects)
  const colCount = normalized.rows[0].length
  const widths = Array.from({ length: colCount }, (_, c) => {
    let widest = 10
    const sampleLimit = Math.min(normalized.rows.length, 500)
    for (let r = 0; r < sampleLimit; r += 1) {
      const lines = normalized.rows[r][c].split("\n")
      for (const line of lines) {
        widest = Math.max(widest, displayWidth(line) + 2)
      }
    }
    return Math.min(60, widest)
  })
  sheet["!cols"] = widths.map((wch) => ({ wch }))

  const workbook = xlsx.utils.book_new()
  xlsx.utils.book_append_sheet(workbook, sheet, sanitizeSheetName(options.sheetName))
  const out = xlsx.write(workbook, { type: "array", bookType: "xlsx", compression: true }) as
    | ArrayBuffer
    | Uint8Array
  return out instanceof Uint8Array
    ? new Uint8Array(out)
    : new Uint8Array(out)
}

// ============================================================================
// Grid Manipulation Transforms
// ============================================================================

export function updateGridCell(
  grid: TableGridData,
  row: number,
  col: number,
  value: string,
): TableGridData {
  if (value.length > TABLE_CONVERTER_LIMITS.maxCellChars) {
    throw new TableConverterError("cellCharLimit")
  }
  const rows = grid.rows.map((r, rIdx) =>
    rIdx === row ? r.map((cell, cIdx) => (cIdx === col ? value : cell)) : r,
  )
  return normalizeGrid(rows, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

export function addGridRow(grid: TableGridData, atIndex?: number): TableGridData {
  const colCount = grid.rows[0]?.length ?? 1
  if (grid.rows.length + 1 > TABLE_CONVERTER_LIMITS.maxRows) {
    throw new TableConverterError("rowLimit")
  }
  const blankRow = Array.from({ length: colCount }, () => "")
  const insertIdx =
    atIndex === undefined ? grid.rows.length : Math.max(0, Math.min(grid.rows.length, atIndex))
  const rows = [
    ...grid.rows.slice(0, insertIdx),
    blankRow,
    ...grid.rows.slice(insertIdx),
  ]
  return normalizeGrid(rows, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

export function deleteGridRow(grid: TableGridData, index: number): TableGridData {
  if (grid.rows.length <= 1) return grid
  const rows = grid.rows.filter((_, i) => i !== index)
  return normalizeGrid(rows, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

export function addGridColumn(grid: TableGridData, atIndex?: number): TableGridData {
  const colCount = grid.rows[0]?.length ?? 0
  if (colCount + 1 > TABLE_CONVERTER_LIMITS.maxColumns) {
    throw new TableConverterError("columnLimit")
  }
  const insertIdx =
    atIndex === undefined ? colCount : Math.max(0, Math.min(colCount, atIndex))
  const rows = grid.rows.map((row) => [
    ...row.slice(0, insertIdx),
    "",
    ...row.slice(insertIdx),
  ])
  const alignments: ColumnAlignment[] = [
    ...grid.alignments.slice(0, insertIdx),
    "left",
    ...grid.alignments.slice(insertIdx),
  ]
  return normalizeGrid(rows, alignments, grid.hasHeader, grid.detectedFormat)
}

export function deleteGridColumn(grid: TableGridData, index: number): TableGridData {
  const colCount = grid.rows[0]?.length ?? 0
  if (colCount <= 1) return grid
  const rows = grid.rows.map((row) => row.filter((_, c) => c !== index))
  const alignments = grid.alignments.filter((_, c) => c !== index)
  return normalizeGrid(rows, alignments, grid.hasHeader, grid.detectedFormat)
}

export function setColumnAlignment(
  grid: TableGridData,
  col: number,
  alignment: ColumnAlignment,
): TableGridData {
  const alignments = grid.alignments.map((a, idx) => (idx === col ? alignment : a))
  return { ...grid, alignments }
}

export function transposeGrid(grid: TableGridData): TableGridData {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader, grid.detectedFormat)
  const srcRows = normalized.rows.length
  const srcCols = normalized.rows[0].length
  if (srcRows > TABLE_CONVERTER_LIMITS.maxColumns) {
    throw new TableConverterError("columnLimit", `${srcRows} > ${TABLE_CONVERTER_LIMITS.maxColumns}`)
  }
  if (srcCols > TABLE_CONVERTER_LIMITS.maxRows) {
    throw new TableConverterError("rowLimit", `${srcCols} > ${TABLE_CONVERTER_LIMITS.maxRows}`)
  }

  const transposed = Array.from({ length: srcCols }, (_, c) =>
    Array.from({ length: srcRows }, (_, r) => normalized.rows[r][c]),
  )
  const alignments = Array.from({ length: srcRows }, (): ColumnAlignment => "left")
  return normalizeGrid(transposed, alignments, grid.hasHeader, grid.detectedFormat)
}

export function trimGridCells(grid: TableGridData): TableGridData {
  const rows = grid.rows.map((row) => row.map((cell) => cell.trim()))
  return normalizeGrid(rows, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

export function removeEmptyGridRows(grid: TableGridData): TableGridData {
  const filtered = grid.rows.filter((row, idx) => {
    if (grid.hasHeader && idx === 0) return true
    return row.some((cell) => cell.trim() !== "")
  })
  if (filtered.length === 0) {
    return normalizeGrid(
      [Array.from({ length: grid.rows[0]?.length ?? 1 }, () => "")],
      grid.alignments,
      grid.hasHeader,
      grid.detectedFormat,
    )
  }
  return normalizeGrid(filtered, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

export function deduplicateGridRows(grid: TableGridData): TableGridData {
  const seen = new Set<string>()
  const deduped: string[][] = []

  for (let i = 0; i < grid.rows.length; i += 1) {
    const row = grid.rows[i]
    if (grid.hasHeader && i === 0) {
      deduped.push(row)
      continue
    }
    const key = JSON.stringify(row)
    if (!seen.has(key)) {
      seen.add(key)
      deduped.push(row)
    }
  }
  return normalizeGrid(deduped, grid.alignments, grid.hasHeader, grid.detectedFormat)
}

// ============================================================================
// 7-Format Exporters & Security Escapers
// ============================================================================

/** Protects spreadsheet imports against CSV formula injection (=, +, -, @). */
export function sanitizeCsvFormulaCell(value: string): string {
  return /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value
}

export function exportDelimitedTable(
  grid: TableGridData,
  delimiter: "," | "\t",
  options: { escapeFormulas?: boolean; bom?: boolean } = {},
): string {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const escapeFormulas = options.escapeFormulas ?? true
  const bom = options.bom ?? false

  const formatCell = (raw: string): string => {
    const value = escapeFormulas ? sanitizeCsvFormulaCell(raw) : raw
    const needsQuotes =
      value.includes(delimiter) ||
      value.includes('"') ||
      value.includes("\n") ||
      value.includes("\r")
    if (!needsQuotes) return value
    return `"${value.replace(/"/g, '""')}"`
  }

  const lines = normalized.rows.map((row) => row.map(formatCell).join(delimiter))
  return `${bom ? "\ufeff" : ""}${lines.join("\n")}`
}

function escapeMarkdownCell(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br>")
    .replace(/(\\*)\|/g, "$1$1\\|")
}

function padMarkdownCell(text: string, targetWidth: number, alignment: ColumnAlignment): string {
  const pad = Math.max(0, targetWidth - displayWidth(text))
  if (pad === 0) return text
  if (alignment === "right") return `${" ".repeat(pad)}${text}`
  if (alignment === "center") {
    const left = Math.floor(pad / 2)
    return `${" ".repeat(left)}${text}${" ".repeat(pad - left)}`
  }
  return `${text}${" ".repeat(pad)}`
}

function markdownAlignmentMarker(alignment: ColumnAlignment, width: number): string {
  if (alignment === "center") {
    return `:${"-".repeat(Math.max(3, width - 2))}:`
  }
  if (alignment === "right") {
    return `${"-".repeat(Math.max(3, width - 1))}:`
  }
  return `:${"-".repeat(Math.max(3, width - 1))}`
}

export function exportMarkdownTable(
  grid: TableGridData,
  options: { prettyAlign?: boolean } = {},
): string {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const prettyAlign = options.prettyAlign ?? true
  const colCount = normalized.rows[0].length

  const headerRow = normalized.hasHeader
    ? normalized.rows[0]
    : Array.from({ length: colCount }, () => "")
  const bodyRows = normalized.hasHeader ? normalized.rows.slice(1) : normalized.rows

  const escapedHeader = headerRow.map(escapeMarkdownCell)
  const escapedBody = bodyRows.map((row) => row.map(escapeMarkdownCell))

  const widths = Array.from({ length: colCount }, (_, c) => {
    const minAlignWidth = normalized.alignments[c] === "center" ? 5 : 4
    if (!prettyAlign) return minAlignWidth
    let maxW = Math.max(minAlignWidth, displayWidth(escapedHeader[c]))
    for (const row of escapedBody) {
      maxW = Math.max(maxW, displayWidth(row[c]))
    }
    return maxW
  })

  const renderRow = (cells: string[]) =>
    `| ${cells
      .map((cell, c) =>
        prettyAlign ? padMarkdownCell(cell, widths[c], normalized.alignments[c]) : cell,
      )
      .join(" | ")} |`

  const dividerRow = `| ${normalized.alignments
    .map((align, c) => markdownAlignmentMarker(align, widths[c]))
    .join(" | ")} |`

  return [renderRow(escapedHeader), dividerRow, ...escapedBody.map(renderRow)].join("\n")
}

/** Escapes all 10 LaTeX special characters (& % $ # _ { } ~ ^ \) in one pass. */
export function escapeLatexText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\n+/g, " ")
    .replace(/[\\&%$#_{}~^]/g, (ch) => {
      switch (ch) {
        case "\\":
          return "\\textbackslash{}"
        case "&":
          return "\\&"
        case "%":
          return "\\%"
        case "$":
          return "\\$"
        case "#":
          return "\\#"
        case "_":
          return "\\_"
        case "{":
          return "\\{"
        case "}":
          return "\\}"
        case "~":
          return "\\textasciitilde{}"
        case "^":
          return "\\textasciicircum{}"
        default:
          return ch
      }
    })
}

export function exportLatexTable(
  grid: TableGridData,
  options: { style?: LatexStyle; wrapTableEnv?: boolean; borders?: boolean } = {},
): string {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const style: LatexStyle = options.style ?? "booktabs"
  const wrapTableEnv = options.wrapTableEnv ?? true
  const borders = options.borders ?? style === "tabular"

  const alignChars = normalized.alignments.map((a) =>
    a === "center" ? "c" : a === "right" ? "r" : "l",
  )
  const colSpec =
    style === "tabular" && borders
      ? `|${alignChars.join("|")}|`
      : alignChars.join("")

  const lines: string[] = []
  const indent = wrapTableEnv ? "    " : "  "
  const outerIndent = wrapTableEnv ? "  " : ""

  if (wrapTableEnv) {
    lines.push("\\begin{table}[htbp]")
    lines.push("  \\centering")
  }
  lines.push(`${outerIndent}\\begin{tabular}{${colSpec}}`)

  if (style === "booktabs") {
    lines.push(`${indent}\\toprule`)
  } else if (borders) {
    lines.push(`${indent}\\hline`)
  }

  normalized.rows.forEach((row, idx) => {
    const formattedRow = `${indent}${row.map(escapeLatexText).join(" & ")} \\\\`
    lines.push(formattedRow)
    if (normalized.hasHeader && idx === 0) {
      lines.push(
        style === "booktabs" ? `${indent}\\midrule` : `${indent}\\hline`,
      )
    } else if (style === "tabular" && borders && idx < normalized.rows.length - 1) {
      lines.push(`${indent}\\hline`)
    }
  })

  if (style === "booktabs") {
    lines.push(`${indent}\\bottomrule`)
  } else if (borders) {
    lines.push(`${indent}\\hline`)
  }

  lines.push(`${outerIndent}\\end{tabular}`)
  if (wrapTableEnv) {
    lines.push("\\end{table}")
  }

  return lines.join("\n")
}

export function escapeSqlIdentifier(name: string, dialect: SqlDialect): string {
  const cleaned = name.replace(/\0/g, "").trim() || "col"
  if (dialect === "mysql") {
    return `\`${cleaned.replace(/`/g, "``")}\``
  }
  return `"${cleaned.replace(/"/g, '""')}"`
}

export function escapeSqlStringLiteral(value: string, dialect: SqlDialect): string {
  const safe = value.replace(/\0/g, "")
  if (dialect === "mysql") {
    const escaped = safe
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "''")
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\x1a/g, "\\Z")
    return `'${escaped}'`
  }
  return `'${safe.replace(/'/g, "''")}'`
}

function widenSqlType(a: SqlColumnType | null, b: SqlColumnType): SqlColumnType {
  if (a === null || a === b) return b
  if ((a === "INT" && b === "REAL") || (a === "REAL" && b === "INT")) return "REAL"
  return "TEXT"
}

export function inferColumnSqlTypes(
  rows: string[][],
  hasHeader: boolean,
): SqlColumnType[] {
  const colCount = rows[0]?.length ?? 0
  const dataRows = hasHeader ? rows.slice(1) : rows
  const types: SqlColumnType[] = new Array(colCount).fill("TEXT")

  for (let c = 0; c < colCount; c += 1) {
    let inferred: SqlColumnType | null = null
    for (const row of dataRows) {
      const trimmed = (row[c] ?? "").trim()
      if (!trimmed) continue

      let cellType: SqlColumnType = "TEXT"
      const lower = trimmed.toLowerCase()
      if (lower === "true" || lower === "false") {
        cellType = "BOOLEAN"
      } else if (/^-?(?:0|[1-9]\d*)$/.test(trimmed)) {
        const num = Number(trimmed)
        if (Number.isSafeInteger(num) && num >= -2147483648 && num <= 2147483647) {
          cellType = "INT"
        }
      } else if (
        /^-?(?:0|[1-9]\d*)(?:\.\d+)$/.test(trimmed) &&
        Number.isFinite(Number(trimmed))
      ) {
        cellType = "REAL"
      }

      inferred = widenSqlType(inferred, cellType)
      if (inferred === "TEXT") break
    }
    types[c] = inferred ?? "TEXT"
  }

  return types
}

function buildSqlColumnNames(grid: TableGridData): string[] {
  const colCount = grid.rows[0].length
  const used = new Set<string>()
  const names: string[] = []

  for (let c = 0; c < colCount; c += 1) {
    const raw = grid.hasHeader ? grid.rows[0][c].trim() : ""
    const base = raw.replace(/\0/g, "") || `col_${c + 1}`
    let candidate = base
    let suffix = 2
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}`
      suffix += 1
    }
    used.add(candidate.toLowerCase())
    names.push(candidate)
  }
  return names
}

export function exportSqlTable(
  grid: TableGridData,
  options: {
    dialect?: SqlDialect
    tableName?: string
    includeCreateTable?: boolean
    includeInsert?: boolean
    emptyAsNull?: boolean
  } = {},
): string {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const dialect: SqlDialect = options.dialect ?? "postgresql"
  const tableName = (options.tableName ?? "").trim() || "my_table"
  const includeCreateTable = options.includeCreateTable ?? true
  const includeInsert = options.includeInsert ?? true
  const emptyAsNull = options.emptyAsNull ?? true

  const colNames = buildSqlColumnNames(normalized)
  const colTypes = inferColumnSqlTypes(normalized.rows, normalized.hasHeader)
  const quotedTable = escapeSqlIdentifier(tableName, dialect)
  const quotedCols = colNames.map((name) => escapeSqlIdentifier(name, dialect))
  const dataRows = normalized.hasHeader ? normalized.rows.slice(1) : normalized.rows

  const chunks: string[] = []

  if (includeCreateTable) {
    const defs = quotedCols.map((col, idx) => `  ${col} ${colTypes[idx]}`)
    chunks.push(`CREATE TABLE ${quotedTable} (\n${defs.join(",\n")}\n);`)
  }

  if (includeInsert && dataRows.length > 0) {
    const formatSqlValue = (raw: string, colType: SqlColumnType): string => {
      const trimmed = raw.trim()
      if (emptyAsNull && trimmed === "") return "NULL"
      if (colType === "INT" || colType === "REAL") {
        if (trimmed === "") return "NULL"
        return trimmed
      }
      if (colType === "BOOLEAN") {
        if (trimmed === "") return "NULL"
        return trimmed.toLowerCase() === "true" ? "TRUE" : "FALSE"
      }
      return escapeSqlStringLiteral(raw, dialect)
    }

    const batchSize = 200
    for (let offset = 0; offset < dataRows.length; offset += batchSize) {
      const batch = dataRows.slice(offset, offset + batchSize)
      const values = batch.map(
        (row) =>
          `  (${row.map((cell, c) => formatSqlValue(cell, colTypes[c])).join(", ")})`,
      )
      chunks.push(
        `INSERT INTO ${quotedTable} (${quotedCols.join(", ")}) VALUES\n${values.join(",\n")};`,
      )
    }
  }

  return chunks.join("\n\n")
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br />")
}

export function exportHtmlTable(
  grid: TableGridData,
  options: { includeAlignment?: boolean } = {},
): string {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const includeAlignment = options.includeAlignment ?? true
  const alignAttr = (c: number) =>
    includeAlignment ? ` align="${normalized.alignments[c]}"` : ""

  const lines: string[] = ["<table>"]

  if (normalized.hasHeader) {
    lines.push("  <thead>")
    lines.push("    <tr>")
    normalized.rows[0].forEach((cell, c) => {
      lines.push(`      <th${alignAttr(c)}>${escapeHtmlText(cell)}</th>`)
    })
    lines.push("    </tr>")
    lines.push("  </thead>")
  }

  const bodyRows = normalized.hasHeader ? normalized.rows.slice(1) : normalized.rows
  lines.push("  <tbody>")
  for (const row of bodyRows) {
    lines.push("    <tr>")
    row.forEach((cell, c) => {
      lines.push(`      <td${alignAttr(c)}>${escapeHtmlText(cell)}</td>`)
    })
    lines.push("    </tr>")
  }
  lines.push("  </tbody>")
  lines.push("</table>")
  return lines.join("\n")
}

function buildJsonObjectKeys(headerRow: string[]): string[] {
  const used = new Set<string>()
  return headerRow.map((raw, idx) => {
    const base = raw.trim() || `col_${idx + 1}`
    let candidate = base
    let suffix = 2
    while (used.has(candidate)) {
      candidate = `${base}_${suffix}`
      suffix += 1
    }
    used.add(candidate)
    return candidate
  })
}

function toJsonRecordsOrArrays(
  grid: TableGridData,
  options: { shape?: JsonShape; inferTypes?: boolean } = {},
): unknown[] {
  const normalized = normalizeGrid(grid.rows, grid.alignments, grid.hasHeader)
  const shape = options.shape ?? "auto"
  const inferTypes = options.inferTypes ?? false

  const useObjects =
    shape === "objects" || (shape === "auto" && normalized.hasHeader)

  if (!useObjects) {
    return normalized.rows.map((row) =>
      row.map((cell) => inferTypedValue(cell, inferTypes)),
    )
  }

  const headerSource = normalized.hasHeader
    ? normalized.rows[0]
    : Array.from({ length: normalized.rows[0].length }, (_, idx) => `col_${idx + 1}`)
  const keys = buildJsonObjectKeys(headerSource)
  const dataRows = normalized.hasHeader ? normalized.rows.slice(1) : normalized.rows

  return dataRows.map((row) => {
    const obj: Record<string, unknown> = {}
    for (let c = 0; c < keys.length; c += 1) {
      obj[keys[c]] = inferTypedValue(row[c], inferTypes)
    }
    return obj
  })
}

export function exportJsonTable(
  grid: TableGridData,
  options: { shape?: JsonShape; inferTypes?: boolean; pretty?: boolean } = {},
): string {
  const payload = toJsonRecordsOrArrays(grid, options)
  return (options.pretty ?? true)
    ? JSON.stringify(payload, null, 2)
    : JSON.stringify(payload)
}

export function exportJsonlTable(
  grid: TableGridData,
  options: { shape?: JsonShape; inferTypes?: boolean } = {},
): string {
  const payload = toJsonRecordsOrArrays(grid, options)
  return payload.map((item) => JSON.stringify(item)).join("\n")
}

export function exportTableText(
  grid: TableGridData,
  format: Exclude<TableExportFormat, "xlsx">,
  options: TableExportOptions = {},
): string {
  switch (format) {
    case "markdown":
      return exportMarkdownTable(grid, {
        prettyAlign: options.markdownPrettyAlign,
      })
    case "latex":
      return exportLatexTable(grid, {
        style: options.latexStyle,
        wrapTableEnv: options.latexWrapTable,
        borders: options.latexBorders,
      })
    case "sql":
      return exportSqlTable(grid, {
        dialect: options.sqlDialect,
        tableName: options.sqlTableName,
        includeCreateTable: options.sqlIncludeCreateTable,
        includeInsert: options.sqlIncludeInsert,
        emptyAsNull: options.sqlEmptyAsNull,
      })
    case "html":
      return exportHtmlTable(grid, {
        includeAlignment: options.htmlIncludeAlignment,
      })
    case "csv":
      return exportDelimitedTable(grid, ",", {
        escapeFormulas: options.csvEscapeFormulas,
        bom: options.csvIncludeBom,
      })
    case "tsv":
      return exportDelimitedTable(grid, "\t", {
        escapeFormulas: options.csvEscapeFormulas,
        bom: options.csvIncludeBom,
      })
    case "json":
      return exportJsonTable(grid, {
        shape: options.jsonShape,
        inferTypes: options.inferTypes,
        pretty: options.jsonPretty,
      })
    case "jsonl":
      return exportJsonlTable(grid, {
        shape: options.jsonShape,
        inferTypes: options.inferTypes,
      })
  }
}
