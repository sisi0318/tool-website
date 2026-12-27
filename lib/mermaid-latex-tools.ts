import katex from "katex"

export const MERMAID_LATEX_LIMITS = {
  mermaidMaxBytes: 200 * 1024, // 200 KB
  latexMaxBytes: 32 * 1024, // 32 KB
  maxExportEdgePx: 8192,
  maxExportPixels: 32_000_000, // 32 MP cap to prevent canvas OOM
  katexMaxSize: 100,
  katexMaxExpand: 500,
  defaultSvgWidth: 640,
  defaultSvgHeight: 360,
} as const

export type StudioMode = "mermaid" | "latex"
export type MermaidThemeChoice = "auto" | "default" | "dark" | "forest" | "neutral"
export type MermaidResolvedTheme = "default" | "dark" | "forest" | "neutral"
export type CanvasBgMode = "checker" | "light" | "dark"
export type PngExportBg = "transparent" | "light" | "dark"
export type PngScale = 2 | 3 | 4
export type LatexWrapMode = "raw" | "inline" | "block"

export type MermaidLatexErrorCode =
  | "emptyInput"
  | "mermaidTooLarge"
  | "latexTooLarge"
  | "mermaidRenderFailed"
  | "latexParseFailed"
  | "invalidSvg"
  | "exportDimensionsExceeded"
  | "rasterFailed"
  | "clipboardFailed"
  | "fileReadFailed"
  | "cancelled"

export class MermaidLatexError extends Error {
  readonly code: MermaidLatexErrorCode
  readonly detail: string

  constructor(code: MermaidLatexErrorCode, detail = "") {
    super(detail || code)
    this.name = "MermaidLatexError"
    this.code = code
    this.detail = detail
  }
}

export type MermaidSampleId = "flowchart" | "sequence" | "class" | "state" | "er" | "gantt"

export interface MermaidSample {
  id: MermaidSampleId
  code: string
}

export const MERMAID_SAMPLES: Record<MermaidSampleId, MermaidSample> = {
  flowchart: {
    id: "flowchart",
    code: `flowchart TD
  Client([客户端请求]) --> Gateway[API 网关鉴权]
  Gateway --> Cache{Redis 缓存命中?}
  Cache -->|命中| FastResp[返回缓存结果]
  Cache -->|未命中| Service[业务服务计算]
  Service --> DB[(PostgreSQL 主库)]
  DB --> WriteCache[回填热点缓存]
  WriteCache --> Resp[返回 JSON 响应]`,
  },
  sequence: {
    id: "sequence",
    code: `sequenceDiagram
  autonumber
  participant U as 用户浏览器
  participant A as 应用服务端
  participant O as OAuth 认证中心
  U->>O: 跳转授权登录 (PKCE)
  O-->>U: 返回一次性授权码 code
  U->>A: 提交 code + code_verifier
  A->>O: 后端换取 Access Token
  O-->>A: 返回 JWT + Refresh Token
  A-->>U: 建立安全会话`,
  },
  class: {
    id: "class",
    code: `classDiagram
  class Document {
    +String id
    +String title
    +Date updatedAt
    +exportSvg() String
    +exportPng(scale) Blob
  }
  class MermaidDiagram {
    +String theme
    +String diagramType
    +render() RenderResult
  }
  class LatexFormula {
    +Boolean displayMode
    +toMathML() String
  }
  Document <|-- MermaidDiagram
  Document <|-- LatexFormula`,
  },
  state: {
    id: "state",
    code: `stateDiagram-v2
  [*] --> Draft: 创建订单
  Draft --> PendingPay: 提交结算
  PendingPay --> Paid: 支付成功
  PendingPay --> Cancelled: 超时关闭
  Paid --> Fulfilled: 发货签收
  Paid --> Refunded: 申请退款
  Fulfilled --> [*]
  Cancelled --> [*]
  Refunded --> [*]`,
  },
  er: {
    id: "er",
    code: `erDiagram
  USER ||--o{ ORDER : places
  ORDER ||--|{ ORDER_ITEM : contains
  PRODUCT ||--o{ ORDER_ITEM : referenced_by
  USER {
    uuid id PK
    string email UK
    timestamp created_at
  }
  ORDER {
    uuid id PK
    uuid user_id FK
    decimal total_amount
    string status
  }
  ORDER_ITEM {
    uuid id PK
    uuid order_id FK
    uuid product_id FK
    int quantity
  }
  PRODUCT {
    uuid id PK
    string sku UK
    decimal unit_price
  }`,
  },
  gantt: {
    id: "gantt",
    code: `gantt
  title Q2 版本交付计划
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 设计与架构
    需求评审与原型     :done, d1, 2026-04-01, 4d
    接口契约冻结       :done, d2, after d1, 3d
  section 核心研发
    渲染引擎与安全沙盒 :active, dev1, after d2, 6d
    高清导出与交互优化 :dev2, after dev1, 4d
  section 测试上线
    集成回归与性能验证 :qa1, after dev2, 3d
    灰度发布与监控     :milestone, rel, after qa1, 1d`,
  },
}

export type LatexSampleId =
  | "euler"
  | "maxwell"
  | "matrix"
  | "bayes"
  | "piecewise"
  | "crossEntropy"

export interface LatexSample {
  id: LatexSampleId
  code: string
  displayMode: boolean
}

export const LATEX_SAMPLES: Record<LatexSampleId, LatexSample> = {
  euler: {
    id: "euler",
    code: String.raw`e^{i\pi} + 1 = 0`,
    displayMode: true,
  },
  maxwell: {
    id: "maxwell",
    code: String.raw`\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\
\nabla \cdot \mathbf{B} &= 0 \\
\nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t} \\
\nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}`,
    displayMode: true,
  },
  matrix: {
    id: "matrix",
    code: String.raw`\mathbf{A}\mathbf{v} = \lambda \mathbf{v}, \quad \det(\mathbf{A} - \lambda \mathbf{I}) = \begin{vmatrix} a_{11}-\lambda & a_{12} \\ a_{21} & a_{22}-\lambda \end{vmatrix} = 0`,
    displayMode: true,
  },
  bayes: {
    id: "bayes",
    code: String.raw`P(A \mid B) = \frac{P(B \mid A)\,P(A)}{\sum_{i=1}^{n} P(B \mid A_i)\,P(A_i)}`,
    displayMode: true,
  },
  piecewise: {
    id: "piecewise",
    code: String.raw`\operatorname{ReLU}_\alpha(x) = \begin{cases}
x, & x \ge 0 \\
\alpha x, & x < 0
\end{cases}`,
    displayMode: true,
  },
  crossEntropy: {
    id: "crossEntropy",
    code: String.raw`\mathcal{L}(\theta) = -\frac{1}{N} \sum_{i=1}^{N} \sum_{c=1}^{C} y_{i,c} \log \hat{y}_{i,c}(\theta)`,
    displayMode: true,
  },
}

export interface LatexSnippet {
  id: string
  symbol: string
  insert: string
  cursorOffset?: number
}

export const LATEX_SNIPPETS: readonly LatexSnippet[] = [
  { id: "frac", symbol: "a/b", insert: String.raw`\frac{a}{b}` },
  { id: "sqrt", symbol: "√x", insert: String.raw`\sqrt{x}` },
  { id: "subSup", symbol: "xᵢ²", insert: String.raw`x_{i}^{2}` },
  { id: "integral", symbol: "∫", insert: String.raw`\int_{a}^{b} f(x)\,dx` },
  { id: "sum", symbol: "∑", insert: String.raw`\sum_{i=1}^{n} x_i` },
  { id: "limit", symbol: "lim", insert: String.raw`\lim_{x \to \infty} f(x)` },
  { id: "partial", symbol: "∂", insert: String.raw`\frac{\partial f}{\partial x}` },
  {
    id: "matrix",
    symbol: "[A]",
    insert: String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
  },
  {
    id: "aligned",
    symbol: "aligned",
    insert: "\\begin{aligned}\n  a &= b + c \\\\\n  d &= e + f\n\\end{aligned}",
  },
  {
    id: "cases",
    symbol: "cases",
    insert: String.raw`\begin{cases} x, & x \ge 0 \\ -x, & x < 0 \end{cases}`,
  },
  { id: "alpha", symbol: "α", insert: String.raw`\alpha` },
  { id: "beta", symbol: "β", insert: String.raw`\beta` },
  { id: "theta", symbol: "θ", insert: String.raw`\theta` },
  { id: "lambda", symbol: "λ", insert: String.raw`\lambda` },
  { id: "pi", symbol: "π", insert: String.raw`\pi` },
  { id: "sigma", symbol: "σ", insert: String.raw`\sigma` },
  { id: "omega", symbol: "Ω", insert: String.raw`\Omega` },
  { id: "infty", symbol: "∞", insert: String.raw`\infty` },
  { id: "leq", symbol: "≤", insert: String.raw`\le` },
  { id: "geq", symbol: "≥", insert: String.raw`\ge` },
  { id: "neq", symbol: "≠", insert: String.raw`\neq` },
  { id: "approx", symbol: "≈", insert: String.raw`\approx` },
]

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function resolveMermaidTheme(
  choice: MermaidThemeChoice,
  isSiteDark: boolean,
): MermaidResolvedTheme {
  if (choice === "auto") return isSiteDark ? "dark" : "default"
  return choice
}

export function validateMermaidInput(source: string): string {
  const normalized = source.replace(/^\uFEFF/, "")
  if (!normalized.trim()) {
    throw new MermaidLatexError("emptyInput")
  }
  const bytes = getUtf8ByteLength(normalized)
  if (bytes > MERMAID_LATEX_LIMITS.mermaidMaxBytes) {
    throw new MermaidLatexError(
      "mermaidTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(MERMAID_LATEX_LIMITS.mermaidMaxBytes)}`,
    )
  }
  return normalized
}

export function validateLatexInput(source: string): string {
  const normalized = source.replace(/^\uFEFF/, "")
  if (!normalized.trim()) {
    throw new MermaidLatexError("emptyInput")
  }
  const bytes = getUtf8ByteLength(normalized)
  if (bytes > MERMAID_LATEX_LIMITS.latexMaxBytes) {
    throw new MermaidLatexError(
      "latexTooLarge",
      `${formatByteSize(bytes)} > ${formatByteSize(MERMAID_LATEX_LIMITS.latexMaxBytes)}`,
    )
  }
  return normalized
}

const MERMAID_HEADER_RE =
  /^(?:flowchart(?:\s+(?:TB|TD|BT|RL|LR))?|graph(?:\s+(?:TB|TD|BT|RL|LR))?|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart|requirementDiagram|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta|radar-beta|treemap-beta|zenuml|venn-beta|info|wardley-beta|ishikawa-beta)\b/i

const LATEX_SIGNAL_RE =
  /\\(?:begin|end|frac|dfrac|tfrac|int|oint|iint|sum|prod|lim|sqrt|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|mathbb|mathcal|mathbf|mathrm|mathit|mathsf|mathtt|operatorname|text|left|right|partial|nabla|infty|cdot|cdots|ldots|times|pm|mp|le|leq|ge|geq|neq|approx|equiv|sim|propto|subset|subseteq|in|notin|cup|cap|forall|exists|rightarrow|leftarrow|Rightarrow|Leftarrow|to|mapsto|quad|qquad|log|ln|sin|cos|tan|exp|det|hat|bar|vec|tilde|overline|underline)\b/

function stripMermaidLeadingMeta(source: string): string {
  let text = source.replace(/^\uFEFF/, "").trimStart()
  // Skip YAML frontmatter (--- ... ---)
  if (text.startsWith("---\n") || text.startsWith("---\r\n")) {
    const endIdx = text.search(/\r?\n---(?:\r?\n|$)/)
    if (endIdx !== -1) {
      text = text.slice(endIdx).replace(/^\r?\n---(?:\r?\n|$)/, "").trimStart()
    }
  }
  // Skip leading Mermaid %% comments & %%{init:...}%% directives
  const lines = text.split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    if (!trimmed || trimmed.startsWith("%%")) {
      i++
      continue
    }
    break
  }
  return lines.slice(i).join("\n").trimStart()
}

export function detectStudioMode(
  source: string,
  fallback: StudioMode = "mermaid",
): StudioMode {
  const cleaned = stripMermaidLeadingMeta(source)
  if (!cleaned) return fallback
  if (MERMAID_HEADER_RE.test(cleaned)) {
    return "mermaid"
  }
  if (LATEX_SIGNAL_RE.test(cleaned)) {
    return "latex"
  }
  // Heuristic: Mermaid arrow syntax like `A --> B` or `A ->> B`
  if (/(?:-->|==>|-.->|-->>|->>|\|\|--o\{|\|\|--\|\{)/.test(cleaned)) {
    return "mermaid"
  }
  // Heuristic: LaTeX subscript/superscript groups like `x_{i}` or `e^{i}`
  if (/[_^]\{[^}]+\}/.test(cleaned)) {
    return "latex"
  }
  return fallback
}

export type UnwrappedDelimiter =
  | "none"
  | "mermaid-fence"
  | "latex-fence"
  | "generic-fence"
  | "double-dollar"
  | "bracket"
  | "paren"
  | "single-dollar"

export interface ResolvedIncomingInput {
  mode: StudioMode
  content: string
  delimiter: UnwrappedDelimiter
  unwrapped: boolean
  displayMode?: boolean
}

/**
 * Unwraps Markdown fenced code blocks (```mermaid ...```, ```latex ...```) and
 * LaTeX math delimiters ($$...$$, \[...\], \(...\), $...$), then routes to the
 * matching studio mode.
 */
export function resolveIncomingInput(
  rawText: string,
  fallbackMode: StudioMode = "mermaid",
): ResolvedIncomingInput {
  const trimmed = rawText.replace(/^\uFEFF/, "").trim()
  if (!trimmed) {
    return {
      mode: fallbackMode,
      content: "",
      delimiter: "none",
      unwrapped: false,
    }
  }

  // 1. Markdown fenced code blocks: ```lang ... ``` or ~~~lang ... ~~~
  const fenceMatch = /^(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*$/.exec(
    trimmed,
  )
  if (fenceMatch) {
    const lang = fenceMatch[2].toLowerCase()
    const body = fenceMatch[3].trim()
    if (lang === "mermaid" || lang === "mmd") {
      return {
        mode: "mermaid",
        content: body,
        delimiter: "mermaid-fence",
        unwrapped: true,
      }
    }
    if (lang === "latex" || lang === "tex" || lang === "math" || lang === "katex") {
      return {
        mode: "latex",
        content: body,
        delimiter: "latex-fence",
        unwrapped: true,
        displayMode: true,
      }
    }
    return {
      mode: detectStudioMode(body, fallbackMode),
      content: body,
      delimiter: "generic-fence",
      unwrapped: true,
    }
  }

  // 2. Display math: $$ ... $$
  if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
    const body = trimmed.slice(2, -2).trim()
    if (body) {
      return {
        mode: "latex",
        content: body,
        delimiter: "double-dollar",
        unwrapped: true,
        displayMode: true,
      }
    }
  }

  // 3. Display math: \[ ... \]
  if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]") && trimmed.length > 4) {
    const body = trimmed.slice(2, -2).trim()
    if (body) {
      return {
        mode: "latex",
        content: body,
        delimiter: "bracket",
        unwrapped: true,
        displayMode: true,
      }
    }
  }

  // 4. Inline math: \( ... \)
  if (trimmed.startsWith("\\(") && trimmed.endsWith("\\)") && trimmed.length > 4) {
    const body = trimmed.slice(2, -2).trim()
    if (body) {
      return {
        mode: "latex",
        content: body,
        delimiter: "paren",
        unwrapped: true,
        displayMode: false,
      }
    }
  }

  // 5. Inline math: $ ... $ (single-line, no unescaped inner $, not plain currency like $100)
  if (
    trimmed.startsWith("$") &&
    trimmed.endsWith("$") &&
    !trimmed.startsWith("$$") &&
    trimmed.length > 2 &&
    !trimmed.includes("\n")
  ) {
    const body = trimmed.slice(1, -1).trim()
    const hasUnescapedDollar = /(?:^|[^\\])\$/.test(body)
    if (body && !hasUnescapedDollar && !/^\d+(?:[.,]\d+)?$/.test(body)) {
      return {
        mode: "latex",
        content: body,
        delimiter: "single-dollar",
        unwrapped: true,
        displayMode: false,
      }
    }
  }

  return {
    mode: detectStudioMode(trimmed, fallbackMode),
    content: trimmed,
    delimiter: "none",
    unwrapped: false,
  }
}

export interface LatexRenderResult {
  html: string
  mathml: string
  rawMathmlOutput: string
  displayMode: boolean
  byteLength: number
}

/**
 * Unwraps KaTeX's outer `<span class="katex">...</span>` wrapper to produce
 * clean `<math xmlns="http://www.w3.org/1998/Math/MathML">...</math>` markup
 * that pastes directly into Microsoft Word / Apple Pages as an editable equation.
 */
export function extractStandaloneMathMl(katexMathmlOutput: string): string {
  const start = katexMathmlOutput.indexOf("<math")
  const end = katexMathmlOutput.lastIndexOf("</math>")
  if (start === -1 || end === -1 || end < start) {
    return katexMathmlOutput.trim()
  }
  return katexMathmlOutput.slice(start, end + "</math>".length).trim()
}

/**
 * Renders LaTeX securely via KaTeX with:
 * - `trust: false` (blocks `\href{javascript:...}`, raw HTML extensions, `\includegraphics`)
 * - `maxSize: 100` (caps arbitrary length/size DoS)
 * - `maxExpand: 500` (blocks recursive macro expansion bombs like `\def\a{\a\a}\a`)
 */
export function renderLatexSafe(
  source: string,
  options: { displayMode?: boolean } = {},
): LatexRenderResult {
  const validSource = validateLatexInput(source)
  const displayMode = options.displayMode ?? true
  const byteLength = getUtf8ByteLength(validSource)

  const baseOptions = {
    displayMode,
    trust: false as const,
    maxSize: MERMAID_LATEX_LIMITS.katexMaxSize,
    maxExpand: MERMAID_LATEX_LIMITS.katexMaxExpand,
    throwOnError: true as const,
    strict: "ignore" as const,
  }

  try {
    const html = katex.renderToString(validSource, {
      ...baseOptions,
      output: "htmlAndMathml",
    })
    const rawMathmlOutput = katex.renderToString(validSource, {
      ...baseOptions,
      output: "mathml",
    })
    const mathml = extractStandaloneMathMl(rawMathmlOutput)
    return {
      html,
      mathml,
      rawMathmlOutput,
      displayMode,
      byteLength,
    }
  } catch (cause) {
    if (cause instanceof MermaidLatexError) throw cause
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new MermaidLatexError("latexParseFailed", detail)
  }
}

export function wrapLatexSource(source: string, wrap: LatexWrapMode): string {
  const trimmed = source.trim()
  if (!trimmed) return ""
  if (wrap === "inline") return `$${trimmed}$`
  if (wrap === "block") return `$$\n${trimmed}\n$$`
  return trimmed
}

export function insertTextAtCursor(
  source: string,
  snippet: string,
  selectionStart: number,
  selectionEnd: number,
): { value: string; cursor: number } {
  const safeStart = Math.max(0, Math.min(selectionStart, source.length))
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, source.length))
  const before = source.slice(0, safeStart)
  const after = source.slice(safeEnd)
  const value = `${before}${snippet}${after}`
  return {
    value,
    cursor: safeStart + snippet.length,
  }
}

export interface SvgOpeningTagMatch {
  start: number
  end: number
  tag: string
}

/**
 * Quote-aware scanner for the root `<svg ...>` opening tag that skips leading
 * XML declarations, DOCTYPEs, and HTML/XML comments so comments containing
 * `<svg ...>` or attribute values containing `>` cannot misparse the tag.
 */
export function findRootSvgOpeningTag(svg: string): SvgOpeningTagMatch | null {
  let i = 0
  const len = svg.length

  while (i < len) {
    const lt = svg.indexOf("<", i)
    if (lt === -1) return null

    // Skip comments <!-- ... -->
    if (svg.startsWith("<!--", lt)) {
      const close = svg.indexOf("-->", lt + 4)
      if (close === -1) return null
      i = close + 3
      continue
    }

    // Skip XML processing instructions <? ... ?>
    if (svg.startsWith("<?", lt)) {
      const close = svg.indexOf("?>", lt + 2)
      if (close === -1) return null
      i = close + 2
      continue
    }

    // Skip <!DOCTYPE ...> or <![CDATA[...]]>
    if (svg.startsWith("<!", lt)) {
      const close = svg.indexOf(">", lt + 2)
      if (close === -1) return null
      i = close + 1
      continue
    }

    // Check if this tag is `<svg` followed by whitespace, `/`, or `>`
    const tagPrefix = svg.slice(lt, lt + 5).toLowerCase()
    if (
      tagPrefix.startsWith("<svg") &&
      (lt + 4 === len || /[\s/>]/.test(svg[lt + 4]))
    ) {
      let quote: string | null = null
      let j = lt + 4
      while (j < len) {
        const ch = svg[j]
        if (quote) {
          if (ch === quote) quote = null
        } else if (ch === '"' || ch === "'") {
          quote = ch
        } else if (ch === ">") {
          return {
            start: lt,
            end: j + 1,
            tag: svg.slice(lt, j + 1),
          }
        }
        j++
      }
      return null
    }

    i = lt + 1
  }

  return null
}

function readSvgAttr(openingTag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
  const match = re.exec(openingTag)
  if (!match) return null
  return match[1] ?? match[2] ?? null
}

function parseSvgNumericLength(raw: string | null): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith("%")) return null
  const match = /^([0-9]+(?:\.[0-9]+)?)(?:px)?$/i.exec(trimmed)
  if (!match) return null
  const num = Number.parseFloat(match[1])
  return Number.isFinite(num) && num > 0 ? num : null
}

export interface SvgDimensions {
  width: number
  height: number
  viewBox: string | null
  source: "attributes" | "viewBox" | "fallback"
}

export function inspectSvgDimensions(
  svg: string,
  fallback?: { width?: number; height?: number },
): SvgDimensions {
  const opening = findRootSvgOpeningTag(svg)
  if (!opening) {
    throw new MermaidLatexError("invalidSvg")
  }

  const widthAttr = parseSvgNumericLength(readSvgAttr(opening.tag, "width"))
  const heightAttr = parseSvgNumericLength(readSvgAttr(opening.tag, "height"))
  const viewBoxRaw = readSvgAttr(opening.tag, "viewBox")

  let vbWidth: number | null = null
  let vbHeight: number | null = null
  if (viewBoxRaw) {
    const parts = viewBoxRaw
      .trim()
      .split(/[\s,]+/)
      .map((part) => Number.parseFloat(part))
    if (
      parts.length === 4 &&
      parts.every((n) => Number.isFinite(n)) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      vbWidth = parts[2]
      vbHeight = parts[3]
    }
  }

  if (widthAttr && heightAttr) {
    return {
      width: Math.ceil(widthAttr),
      height: Math.ceil(heightAttr),
      viewBox: viewBoxRaw,
      source: "attributes",
    }
  }

  if (vbWidth && vbHeight) {
    return {
      width: Math.ceil(vbWidth),
      height: Math.ceil(vbHeight),
      viewBox: viewBoxRaw,
      source: "viewBox",
    }
  }

  const fbW =
    fallback?.width && Number.isFinite(fallback.width) && fallback.width > 0
      ? Math.ceil(fallback.width)
      : MERMAID_LATEX_LIMITS.defaultSvgWidth
  const fbH =
    fallback?.height && Number.isFinite(fallback.height) && fallback.height > 0
      ? Math.ceil(fallback.height)
      : MERMAID_LATEX_LIMITS.defaultSvgHeight

  return {
    width: widthAttr ? Math.ceil(widthAttr) : fbW,
    height: heightAttr ? Math.ceil(heightAttr) : fbH,
    viewBox: viewBoxRaw,
    source: "fallback",
  }
}

export interface PlannedRasterDimensions {
  width: number
  height: number
  scale: PngScale
  pixels: number
}

export function validateRasterExportDimensions(
  baseWidth: number,
  baseHeight: number,
  scale: PngScale,
): PlannedRasterDimensions {
  if (
    !Number.isFinite(baseWidth) ||
    !Number.isFinite(baseHeight) ||
    baseWidth <= 0 ||
    baseHeight <= 0
  ) {
    throw new MermaidLatexError("invalidSvg")
  }
  const width = Math.max(1, Math.round(baseWidth * scale))
  const height = Math.max(1, Math.round(baseHeight * scale))
  const pixels = width * height
  if (
    width > MERMAID_LATEX_LIMITS.maxExportEdgePx ||
    height > MERMAID_LATEX_LIMITS.maxExportEdgePx ||
    pixels > MERMAID_LATEX_LIMITS.maxExportPixels
  ) {
    throw new MermaidLatexError(
      "exportDimensionsExceeded",
      `${width}×${height} (${(pixels / 1_000_000).toFixed(1)} MP)`,
    )
  }
  return { width, height, scale, pixels }
}

export function resolveExportBgColor(bg: PngExportBg): string | null {
  if (bg === "light") return "#ffffff"
  if (bg === "dark") return "#141815"
  return null
}

function stripMaxWidthFromOpeningTag(openingTag: string): string {
  return openingTag.replace(
    /\s+\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
    (_full, dbl: string | undefined, sgl: string | undefined) => {
      const raw = dbl ?? sgl ?? ""
      const kept = raw
        .split(";")
        .map((decl) => decl.trim())
        .filter((decl) => {
          if (!decl) return false
          const colonIdx = decl.indexOf(":")
          if (colonIdx === -1) return true
          const prop = decl.slice(0, colonIdx).trim().toLowerCase()
          return prop !== "max-width"
        })
      if (kept.length === 0) return ""
      const quote = dbl !== undefined ? '"' : "'"
      return ` style=${quote}${kept.join(";")}${quote}`
    },
  )
}

/**
 * Ensures an SVG has explicit `xmlns`, numeric `width`/`height`, and `viewBox`,
 * and strips root inline `max-width` (e.g. emitted by Mermaid v13) so preview zoom
 * and multi-scale PNG/SVG exports scale without being locked at 1x width.
 */
export function prepareSvgForExport(
  svg: string,
  options: {
    width?: number
    height?: number
    bgColor?: string | null
  } = {},
): { svg: string; width: number; height: number } {
  const opening = findRootSvgOpeningTag(svg)
  if (!opening) {
    throw new MermaidLatexError("invalidSvg")
  }

  const dims = inspectSvgDimensions(svg, {
    width: options.width,
    height: options.height,
  })
  const width = Math.max(1, Math.round(options.width ?? dims.width))
  const height = Math.max(1, Math.round(options.height ?? dims.height))

  let tag = stripMaxWidthFromOpeningTag(opening.tag)
  if (!/\bxmlns\s*=/i.test(tag)) {
    tag = tag.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  }

  if (/\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/i.test(tag)) {
    tag = tag.replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/i, `width="${width}"`)
  } else {
    tag = tag.replace(/\s*\/?>$/, (end) => ` width="${width}"${end}`)
  }

  if (/\bheight\s*=\s*(?:"[^"]*"|'[^']*')/i.test(tag)) {
    tag = tag.replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*')/i, `height="${height}"`)
  } else {
    tag = tag.replace(/\s*\/?>$/, (end) => ` height="${height}"${end}`)
  }

  if (!/\bviewBox\s*=/i.test(tag)) {
    tag = tag.replace(
      /\s*\/?>$/,
      (end) => ` viewBox="0 0 ${dims.width} ${dims.height}"${end}`,
    )
  }

  let bgRect = ""
  if (options.bgColor && !opening.tag.trimEnd().endsWith("/>")) {
    let minX = 0
    let minY = 0
    if (dims.viewBox) {
      const parts = dims.viewBox
        .trim()
        .split(/[\s,]+/)
        .map((p) => Number.parseFloat(p))
      if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
        minX = parts[0]
        minY = parts[1]
      }
    }
    bgRect = `<rect x="${minX}" y="${minY}" width="100%" height="100%" fill="${options.bgColor}"/>`
  }

  const rebuilt = `${svg.slice(0, opening.start)}${tag}${bgRect}${svg.slice(opening.end)}`
  return {
    svg: rebuilt,
    width,
    height,
  }
}

/**
 * Strips `<annotation>...</annotation>` from KaTeX MathML so standalone MathML
 * rendered inside SVG `<foreignObject>` displays only the typeset math tree.
 */
function stripMathMlAnnotation(mathml: string): string {
  return mathml.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, "")
}

/**
 * Builds a clean, self-contained SVG document wrapping pure MathML inside an
 * XHTML `<foreignObject>`. Uses native browser MathML math fonts without
 * external network or `@font-face` fetches.
 */
export function buildLatexStandaloneSvg(
  mathml: string,
  options: {
    width?: number
    height?: number
    fontSizePx?: number
    bg?: PngExportBg
  } = {},
): { svg: string; width: number; height: number } {
  const cleanedMathMl = stripMathMlAnnotation(extractStandaloneMathMl(mathml))
  if (!cleanedMathMl.includes("<math")) {
    throw new MermaidLatexError("invalidSvg")
  }

  const fontSizePx = Math.max(12, Math.min(96, Math.round(options.fontSizePx ?? 24)))
  const padX = Math.round(fontSizePx * 1.1)
  const padY = Math.round(fontSizePx * 0.85)
  const contentW = Math.max(120, Math.ceil(options.width ?? 360))
  const contentH = Math.max(48, Math.ceil(options.height ?? Math.round(fontSizePx * 2.6)))
  const width = contentW + padX * 2
  const height = contentH + padY * 2

  const bg = options.bg ?? "transparent"
  const bgColor = resolveExportBgColor(bg)
  const fgColor = bg === "dark" ? "#f1f5f9" : "#111827"
  const bgRect = bgColor
    ? `<rect x="0" y="0" width="${width}" height="${height}" fill="${bgColor}"/>`
    : ""

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    bgRect,
    `<foreignObject x="0" y="0" width="${width}" height="${height}">`,
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;display:flex;align-items:center;justify-content:center;padding:${padY}px ${padX}px;box-sizing:border-box;color:${fgColor};font-size:${fontSizePx}px;line-height:1.4;font-family:'Cambria Math','STIX Two Math','Latin Modern Math',serif;">`,
    cleanedMathMl,
    `</div>`,
    `</foreignObject>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join("")

  return { svg, width, height }
}
