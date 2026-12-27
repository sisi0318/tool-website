import { computeLineDiff, type DiffLine } from "@/lib/text-diff"

export const CJK_POLISHER_LIMITS = {
  maxInputBytes: 2 * 1024 * 1024, // 2 MB UTF-8
  maxInlineDiffChars: 1_500,
  maxRenderedDiffLines: 2_000,
} as const

export type CjkPolisherErrorCode = "inputTooLarge"

export class CjkPolisherError extends Error {
  constructor(
    readonly code: CjkPolisherErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = "CjkPolisherError"
  }
}

export type QuoteStyle = "none" | "curly" | "corner"
export type CjkPolisherPresetId = "markdown" | "pdf-ocr" | "copywriting"
export type CjkPolisherSampleId = "markdown" | "pdf-ocr" | "copywriting"

export interface CjkPolisherOptions {
  /** Protect YAML Frontmatter, fenced/inline code, LaTeX, Markdown link targets, bare URLs, emails & HTML tags */
  protectMarkdownAndCode: boolean
  /** Reflow soft PDF / OCR line breaks inside paragraphs while preserving real structure */
  unwrapPdfLineBreaks: boolean
  /** Rejoin English words split across lines with trailing hyphen (e.g. algo-\nrithm -> algorithm) */
  joinHyphenatedWords: boolean
  /** Pangu spacing: insert halfwidth space between CJK ideographs and Latin/digits (keeping units attached) */
  addCjkLatinSpace: boolean
  /** Remove accidental horizontal spaces between CJK characters */
  removeSpacesBetweenCjk: boolean
  /** Remove redundant horizontal spaces adjacent to fullwidth CJK punctuation */
  removeSpacesAroundFullwidthPunct: boolean
  /** Context-aware halfwidth-to-fullwidth punctuation conversion in CJK clauses */
  normalizePunctuation: boolean
  /** Quote style conversion in CJK context */
  quoteStyle: QuoteStyle
  /** Normalize fullwidth Latin letters, digits, and ideographic spaces to halfwidth */
  convertFullwidthAlnum: boolean
  /** Strip trailing spaces/tabs at end of lines */
  trimTrailingWhitespace: boolean
  /** Collapse 3+ consecutive newlines down to a single blank line */
  collapseBlankLines: boolean
}

export interface ProtectedBreakdown {
  frontmatter: number
  fencedCode: number
  inlineCode: number
  latex: number
  markdownLinks: number
  urlsAndEmails: number
  htmlTags: number
}

export interface CjkPolisherStats {
  spacesAdded: number
  spacesRemoved: number
  punctuationFixed: number
  lineBreaksUnwrapped: number
  hyphensJoined: number
  fullwidthNormalized: number
  blankLinesCollapsed: number
  protectedBlocks: number
  protectedBreakdown: ProtectedBreakdown
  totalChanges: number
  originalChars: number
  polishedChars: number
  originalLines: number
  polishedLines: number
}

export interface PolishResult {
  output: string
  normalizedInput: string
  stats: CjkPolisherStats
  hasChanges: boolean
}

export interface InlineDiffSpan {
  type: "unchanged" | "added" | "removed"
  text: string
}

export interface PairedDiffRow {
  kind: "unchanged" | "added" | "removed" | "modified"
  oldLineNumber: number | null
  newLineNumber: number | null
  oldContent?: string
  newContent?: string
  oldSpans?: InlineDiffSpan[]
  newSpans?: InlineDiffSpan[]
}

export const CJK_POLISHER_PRESETS: Record<CjkPolisherPresetId, CjkPolisherOptions> = {
  markdown: {
    protectMarkdownAndCode: true,
    unwrapPdfLineBreaks: false,
    joinHyphenatedWords: true,
    addCjkLatinSpace: true,
    removeSpacesBetweenCjk: true,
    removeSpacesAroundFullwidthPunct: true,
    normalizePunctuation: true,
    quoteStyle: "none",
    convertFullwidthAlnum: true,
    trimTrailingWhitespace: true,
    collapseBlankLines: true,
  },
  "pdf-ocr": {
    protectMarkdownAndCode: true,
    unwrapPdfLineBreaks: true,
    joinHyphenatedWords: true,
    addCjkLatinSpace: true,
    removeSpacesBetweenCjk: true,
    removeSpacesAroundFullwidthPunct: true,
    normalizePunctuation: true,
    quoteStyle: "curly",
    convertFullwidthAlnum: true,
    trimTrailingWhitespace: true,
    collapseBlankLines: true,
  },
  copywriting: {
    protectMarkdownAndCode: true,
    unwrapPdfLineBreaks: false,
    joinHyphenatedWords: false,
    addCjkLatinSpace: true,
    removeSpacesBetweenCjk: true,
    removeSpacesAroundFullwidthPunct: true,
    normalizePunctuation: true,
    quoteStyle: "curly",
    convertFullwidthAlnum: true,
    trimTrailingWhitespace: true,
    collapseBlankLines: true,
  },
}

export const DEFAULT_CJK_POLISHER_OPTIONS: CjkPolisherOptions = {
  ...CJK_POLISHER_PRESETS.markdown,
}

export const CJK_POLISHER_SAMPLES: Record<
  CjkPolisherSampleId,
  { preset: CjkPolisherPresetId; filename: string; content: string }
> = {
  markdown: {
    preset: "markdown",
    filename: "nextjs-guide.md",
    content: `---
title: Next.js16与React19技术指南
version: v1.2.3
---

# 第1章:快速开始

欢迎使用Next.js16与React19进行开发!请在\`next.config.mjs\`中确认配置,构建速度可提升50%以上,响应耗时约30ms,室温30°C下内存占用仅16MB,单页宽度100px自适应.
版本号v1.2.3发布于14:30,圆周率取3.14,样本量达到1,024条.更多详情请查阅[Next.js官方文档](https://nextjs.org/docs/v1.2.3),或联系dev@example.com反馈.

\`\`\`ts
// 代码块内部严格原样保护,不做任何中英文空格或标点改动
const notice = "欢迎使用Next.js16,版本v1.2.3!";
const maxUsers = 1024;
\`\`\`

行内公式$E=mc^2$与块级公式:

$$
\\sum_{i=1}^{n} x_i = 1,024
$$

Hello, world! This is a pure English sentence (v1.2.3 at 14:30, e.g. next.config.mjs).`,
  },
  "pdf-ocr": {
    preset: "pdf-ocr",
    filename: "ocr-paper-extract.md",
    content: `## 3.2 实验结果与性能分析

在本次对比实验中，我们测试了Ｔｒａｎｓｆｏｒｍｅｒ架构
在中文长文本处理任务上的表现。实验表明，采用新的分段
压缩algo-
rithm后，显存占用降低了42%，吞吐量提升至1,280
tokens/s，推理延迟稳定在18.5ms以内。

    值得注意的是，以下三类结构应当在清洗断行时完整保留：
1. 保持Markdown标题与列表项不被错误拼接
2. 保留英文专业术语与跨行连字符还原，例如multi-
modal与auto-
regressive模型
（一）中文括号编号条目保持独立成行

| 模型版本 | 准确率 | 平均耗时 |
| --- | --- | --- |
| Baseline v1.0 | 88.4% | 32ms |
| Ours v2.1 | 94.7% | 18.5ms |

> 引用段落中的伪换行
> 也应保留引用块前缀结构。`,
  },
  copywriting: {
    preset: "copywriting",
    filename: "release-notes.txt",
    content: `【产品更新公告】Ｖ２．５版本正式发布!

亲爱的用户:
本次更新带来了全新的"盘古之白"中 文 排 版引擎(支持Markdown保护),重点优化以下体验:
1. 修复了全角数字１２３与字母ＡＢＣ混排导致的视觉错位问题,阅读更舒适 ;
2. 自动清理中 文 标 点 两侧的多余空格 , 统一弯引号与直角引号风格 ?
3. 支持直接导入.txt与.md文件(最大2MB),处理速度提升50%以上!



欢迎访问https://example.com/changelog查看完整日志,祝使用愉快!`,
  },
}

// ============================================================================
// Unicode & Character Classes
// ============================================================================

/** CJK Unified Ideographs, Extension A, Compatibility Ideographs, Hiragana, Katakana, Bopomofo, Hangul */
const CJK_CLASS =
  "\\u2E80-\\u2EFF\\u2F00-\\u2FDF\\u3040-\\u309F\\u30A0-\\u30FF\\u3100-\\u312F\\u3200-\\u32FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF"

const CJK_CHAR_RE = new RegExp(`[${CJK_CLASS}]`)
const LATIN_OR_DIGIT_CLASS = "A-Za-z0-9\\u00C0-\\u024F"

const CJK_FULLWIDTH_PUNCT = "，。；：？！、（）《》〈〉【】「」『』“”‘’—…·～"
const CJK_CLOSING_PUNCT_RE = /[）”’」』】》〉]/

const ENGLISH_ABBREV_RE =
  /(?:^|[^A-Za-z])(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|No|Fig|Eq|Sec|Ch|Vol|Inc|Ltd|Corp|Co|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec)$/i

const utf8Encoder = new TextEncoder()

export function getUtf8ByteLength(text: string): number {
  if (text.length === 0) return 0
  return utf8Encoder.encode(text).byteLength
}

function createEmptyStats(): CjkPolisherStats {
  return {
    spacesAdded: 0,
    spacesRemoved: 0,
    punctuationFixed: 0,
    lineBreaksUnwrapped: 0,
    hyphensJoined: 0,
    fullwidthNormalized: 0,
    blankLinesCollapsed: 0,
    protectedBlocks: 0,
    protectedBreakdown: {
      frontmatter: 0,
      fencedCode: 0,
      inlineCode: 0,
      latex: 0,
      markdownLinks: 0,
      urlsAndEmails: 0,
      htmlTags: 0,
    },
    totalChanges: 0,
    originalChars: 0,
    polishedChars: 0,
    originalLines: 0,
    polishedLines: 0,
  }
}

// ============================================================================
// Layer A: Block-Level Structural Tokenizer (Frontmatter, Fenced Code, Block LaTeX)
// ============================================================================

type BlockToken =
  | { kind: "text"; value: string }
  | { kind: "protected"; category: "frontmatter" | "fencedCode" | "latex"; value: string }

function splitProtectedBlocks(input: string, stats: CjkPolisherStats): BlockToken[] {
  const tokens: BlockToken[] = []
  const lines = input.split("\n")
  let i = 0
  let textBuffer: string[] = []

  const flushText = () => {
    if (textBuffer.length > 0) {
      tokens.push({ kind: "text", value: textBuffer.join("\n") })
      textBuffer = []
    }
  }

  // 1. YAML Frontmatter only at line 0
  if (lines.length >= 3 && /^---[ \t]*$/.test(lines[0])) {
    let closeIdx = -1
    let hasYamlKey = false
    for (let j = 1; j < lines.length; j++) {
      if (/^---[ \t]*$/.test(lines[j]) || /^\.\.\.[ \t]*$/.test(lines[j])) {
        closeIdx = j
        break
      }
      if (/^\s*[A-Za-z0-9_.-]+\s*:/.test(lines[j])) {
        hasYamlKey = true
      }
    }
    if (closeIdx > 1 && hasYamlKey) {
      tokens.push({
        kind: "protected",
        category: "frontmatter",
        value: lines.slice(0, closeIdx + 1).join("\n"),
      })
      stats.protectedBreakdown.frontmatter += 1
      stats.protectedBlocks += 1
      i = closeIdx + 1
    }
  }

  while (i < lines.length) {
    const line = lines[i]

    // 2. Fenced Code Block (``` or ~~~)
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const fenceChar = fence[0]
      const info = fenceMatch[2]
      // CommonMark: backtick fence info string cannot contain backticks
      if (fenceChar === "~" || !info.includes("`")) {
        flushText()
        const start = i
        i += 1
        const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fence.length},}[ \\t]*$`)
        while (i < lines.length) {
          if (closeRe.test(lines[i])) {
            i += 1
            break
          }
          i += 1
        }
        tokens.push({
          kind: "protected",
          category: "fencedCode",
          value: lines.slice(start, i).join("\n"),
        })
        stats.protectedBreakdown.fencedCode += 1
        stats.protectedBlocks += 1
        continue
      }
    }

    // 3. Multi-line Block LaTeX Math ($$ ... $$)
    if (/^[ \t]*\$\$[ \t]*$/.test(line)) {
      let closeIdx = -1
      for (let j = i + 1; j < lines.length; j++) {
        if (/^[ \t]*\$\$[ \t]*$/.test(lines[j])) {
          closeIdx = j
          break
        }
      }
      if (closeIdx !== -1) {
        flushText()
        tokens.push({
          kind: "protected",
          category: "latex",
          value: lines.slice(i, closeIdx + 1).join("\n"),
        })
        stats.protectedBreakdown.latex += 1
        stats.protectedBlocks += 1
        i = closeIdx + 1
        continue
      }
    }

    textBuffer.push(line)
    i += 1
  }

  flushText()
  return tokens
}

// ============================================================================
// PDF / OCR Line-Break Reflower
// ============================================================================

const STRUCTURAL_LINE_START_RE =
  /^(?:[ \t]*#{1,6}[ \t]+|[ \t]*>[ \t]?|[ \t]*[-*+][ \t]+|[ \t]*\d+[.)][ \t]+|[ \t]*[（(][一二三四五六七八九十百千\d]+[）)]|[ \t]*[一二三四五六七八九十百千]+[、.．][ \t]*|[ \t]*第[一二三四五六七八九十百千\d]+[章节条款篇部分]|[ \t]*(?:[-*_][ \t]*){3,}$|[ \t]*\||[ \t]*\[[^\]]+\]:[ \t]+\S|[ \t]*<\/?(?:div|p|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|pre|blockquote|section|article|header|footer|hr|br)\b)/i

const PARAGRAPH_INDENT_RE = /^(?:\t| {2,}|\u3000+)/

const STRONG_SENTENCE_END_RE = /[。！？!?…][”’」』）】"'\]]*$/

function visualLineWidth(line: string): number {
  let width = 0
  for (const ch of line.trim()) {
    width += CJK_CHAR_RE.test(ch) || CJK_FULLWIDTH_PUNCT.includes(ch) ? 2 : 1
  }
  return width
}

function isStandaloneStructuralLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (/^#{1,6}[ \t]+/.test(trimmed)) return true
  if (/^(?:[-*_][ \t]*){3,}$/.test(trimmed)) return true
  if (/^\|/.test(trimmed)) return true
  if (/^>/.test(trimmed)) return true
  if (/^\[[^\]]+\]:[ \t]+\S/.test(trimmed)) return true
  if (/^<\/?(?:div|p|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|pre|blockquote|section|article|header|footer|hr|br)\b/i.test(trimmed)) {
    return true
  }
  return false
}

function unwrapPdfLines(
  text: string,
  options: CjkPolisherOptions,
  stats: CjkPolisherStats,
): string {
  const lines = text.split("\n")
  if (lines.length <= 1) return text

  // Compute reference line widths per blank-separated paragraph group
  const groupRefWidths = new Array<number>(lines.length).fill(0)
  const groupLineCounts = new Array<number>(lines.length).fill(0)
  let gStart = 0
  while (gStart < lines.length) {
    if (lines[gStart].trim() === "") {
      gStart += 1
      continue
    }
    let gEnd = gStart
    const widths: number[] = []
    while (gEnd < lines.length && lines[gEnd].trim() !== "") {
      widths.push(visualLineWidth(lines[gEnd]))
      gEnd += 1
    }
    const maxW = widths.length > 0 ? Math.max(...widths) : 0
    const count = gEnd - gStart
    for (let k = gStart; k < gEnd; k++) {
      groupRefWidths[k] = maxW
      groupLineCounts[k] = count
    }
    gStart = gEnd
  }

  const outputLines: string[] = []
  let current = lines[0]
  let currentLastLineWidth = visualLineWidth(lines[0])

  for (let i = 1; i < lines.length; i++) {
    const next = lines[i]
    const prevTrimmed = current.trimEnd()
    const nextTrimmed = next.trim()

    let shouldJoin = true

    if (prevTrimmed.trim() === "" || nextTrimmed === "") {
      shouldJoin = false
    } else if (isStandaloneStructuralLine(prevTrimmed)) {
      shouldJoin = false
    } else if (STRUCTURAL_LINE_START_RE.test(next)) {
      shouldJoin = false
    } else if (/(?: {2}|\\)$/.test(current)) {
      // Explicit Markdown hard line break
      shouldJoin = false
    } else if (STRONG_SENTENCE_END_RE.test(prevTrimmed)) {
      // Strong sentence ending followed by indented new paragraph or noticeably short line
      if (PARAGRAPH_INDENT_RE.test(next)) {
        shouldJoin = false
      } else if (
        groupLineCounts[i - 1] >= 3 &&
        groupRefWidths[i - 1] >= 20 &&
        currentLastLineWidth < groupRefWidths[i - 1] * 0.72
      ) {
        shouldJoin = false
      }
    }

    if (!shouldJoin) {
      outputLines.push(current)
      current = next
      currentLastLineWidth = visualLineWidth(next)
      continue
    }

    const nextClean = next.trimStart()
    // 1. English cross-line hyphenated word join (e.g. algo-\nrithm -> algorithm)
    if (
      options.joinHyphenatedWords &&
      /[A-Za-z]{2,}-$/.test(prevTrimmed) &&
      !/--$/.test(prevTrimmed) &&
      /^[a-z]/.test(nextClean)
    ) {
      current = prevTrimmed.slice(0, -1) + nextClean
      stats.hyphensJoined += 1
      stats.lineBreaksUnwrapped += 1
      currentLastLineWidth = visualLineWidth(next)
      continue
    }

    const lastChar = prevTrimmed[prevTrimmed.length - 1]
    const firstChar = nextClean[0]
    const lastIsCjk = CJK_CHAR_RE.test(lastChar) || CJK_FULLWIDTH_PUNCT.includes(lastChar)
    const firstIsCjk = CJK_CHAR_RE.test(firstChar) || CJK_FULLWIDTH_PUNCT.includes(firstChar)

    if (lastIsCjk && firstIsCjk) {
      // Seamless join between CJK lines
      current = prevTrimmed + nextClean
    } else if (!lastIsCjk && !firstIsCjk) {
      // Latin/digit/ASCII lines need a single space
      current = `${prevTrimmed} ${nextClean}`
    } else {
      // CJK <-> Latin boundary: join directly; if addCjkLatinSpace is enabled, Pangu pass inserts space cleanly
      // If addCjkLatinSpace is disabled, keep direct join unless ASCII punct precedes CJK
      current = prevTrimmed + nextClean
    }

    stats.lineBreaksUnwrapped += 1
    currentLastLineWidth = visualLineWidth(next)
  }

  outputLines.push(current)
  return outputLines.join("\n")
}

// ============================================================================
// Layer B: Inline Sentinel Protection (Zero-Collision PUA Placeholders)
// ============================================================================

/**
 * Sentinel encoding in Unicode Private Use Area:
 * - \uE000 <hex-digits in \uE010..\uE01F> \uE001 : opaque protected span (code, latex, html, mdLink, literal PUA)
 * - \uE100 <hex-digits in \uE010..\uE01F> \uE101 : spaceable protected span (bare URL, email)
 */
const SENTINEL_OPAQUE_START = "\uE000"
const SENTINEL_OPAQUE_END = "\uE001"
const SENTINEL_SPACEABLE_START = "\uE100"
const SENTINEL_SPACEABLE_END = "\uE101"
const SENTINEL_DIGIT_BASE = 0xe010

const SENTINEL_RESTORE_RE = /(?:\uE000([\uE010-\uE01F]+)\uE001|\uE100([\uE010-\uE01F]+)\uE101)/g

function encodeSentinelIndex(index: number): string {
  const hex = index.toString(16)
  let out = ""
  for (let i = 0; i < hex.length; i++) {
    out += String.fromCharCode(SENTINEL_DIGIT_BASE + parseInt(hex[i], 16))
  }
  return out
}

function decodeSentinelIndex(encoded: string): number {
  let hex = ""
  for (let i = 0; i < encoded.length; i++) {
    hex += (encoded.charCodeAt(i) - SENTINEL_DIGIT_BASE).toString(16)
  }
  return parseInt(hex, 16)
}

interface PlaceholderStore {
  values: string[]
  addOpaque(raw: string): string
  addSpaceable(raw: string): string
  restore(text: string): string
}

function createPlaceholderStore(): PlaceholderStore {
  const values: string[] = []
  return {
    values,
    addOpaque(raw: string): string {
      const idx = values.length
      values.push(raw)
      return `${SENTINEL_OPAQUE_START}${encodeSentinelIndex(idx)}${SENTINEL_OPAQUE_END}`
    },
    addSpaceable(raw: string): string {
      const idx = values.length
      values.push(raw)
      return `${SENTINEL_SPACEABLE_START}${encodeSentinelIndex(idx)}${SENTINEL_SPACEABLE_END}`
    },
    restore(text: string): string {
      return text.replace(SENTINEL_RESTORE_RE, (_m, opaqueDigits, spaceableDigits) => {
        const idx = decodeSentinelIndex(opaqueDigits ?? spaceableDigits)
        return values[idx] ?? ""
      })
    },
  }
}

/** Find matching closing ')' for Markdown link destination, supporting balanced parens & <url> */
function scanMarkdownLinkDestination(text: string, openParenIdx: number): number {
  let i = openParenIdx + 1
  const len = text.length

  // Skip leading whitespace
  while (i < len && (text[i] === " " || text[i] === "\t")) i += 1
  if (i >= len) return -1

  // Angle-bracket destination: (<url>)
  if (text[i] === "<") {
    i += 1
    while (i < len && text[i] !== ">" && text[i] !== "\n") {
      if (text[i] === "\\" && i + 1 < len) i += 2
      else i += 1
    }
    if (i >= len || text[i] !== ">") return -1
    i += 1
  }

  let depth = 1
  let inQuote: string | null = null
  while (i < len && text[i] !== "\n") {
    const ch = text[i]
    if (ch === "\\" && i + 1 < len) {
      i += 2
      continue
    }
    if (inQuote) {
      if (ch === inQuote) inQuote = null
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      i += 1
      continue
    }
    if (ch === "(") {
      depth += 1
    } else if (ch === ")") {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

/** Scan Markdown link/image label starting at '['; returns closing ']' index or -1 */
function scanMarkdownLinkLabel(text: string, openBracketIdx: number): number {
  let i = openBracketIdx + 1
  const len = text.length
  let depth = 1
  while (i < len && text[i] !== "\n") {
    const ch = text[i]
    if (ch === "\\" && i + 1 < len) {
      i += 2
      continue
    }
    if (ch === "`") {
      let ticks = 1
      while (i + ticks < len && text[i + ticks] === "`") ticks += 1
      const close = text.indexOf("`".repeat(ticks), i + ticks)
      if (close !== -1 && !text.slice(i, close).includes("\n")) {
        i = close + ticks
        continue
      }
    }
    if (ch === "[") {
      depth += 1
    } else if (ch === "]") {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

const BARE_URL_AT_RE =
  /^(?:https?|ftp):\/\/[^\s<>"'\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]+/i
const EMAIL_AT_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/
const HTML_COMMENT_AT_RE = /^<!--[\s\S]*?-->/
const HTML_TAG_AT_RE = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+(?:[^<>'"`]|"[^"]*"|'[^']*')*?)?\/?>/
const AUTOLINK_AT_RE = /^<(?:(?:https?|ftp|mailto):[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>/i

function trimBareUrlTrailingPunct(rawUrl: string): string {
  let end = rawUrl.length
  while (end > 0) {
    const last = rawUrl[end - 1]
    if (/[.,;:!?]/.test(last)) {
      end -= 1
      continue
    }
    if (last === ")") {
      const slice = rawUrl.slice(0, end)
      const opens = (slice.match(/\(/g) ?? []).length
      const closes = (slice.match(/\)/g) ?? []).length
      if (closes > opens) {
        end -= 1
        continue
      }
    }
    if (last === "]") {
      const slice = rawUrl.slice(0, end)
      const opens = (slice.match(/\[/g) ?? []).length
      const closes = (slice.match(/\]/g) ?? []).length
      if (closes > opens) {
        end -= 1
        continue
      }
    }
    break
  }
  return rawUrl.slice(0, end)
}

function maskInlineProtectedTokens(
  text: string,
  store: PlaceholderStore,
  options: CjkPolisherOptions,
  stats: CjkPolisherStats,
  polishLabel: (label: string) => string,
): string {
  let out = ""
  let i = 0
  const len = text.length

  while (i < len) {
    const ch = text[i]
    const code = ch.charCodeAt(0)

    // 0. Preserve any literal PUA chars already in input to guarantee zero sentinel collision
    if (code >= 0xe000 && code <= 0xe1ff) {
      let j = i + 1
      while (j < len && text.charCodeAt(j) >= 0xe000 && text.charCodeAt(j) <= 0xe1ff) j += 1
      out += store.addOpaque(text.slice(i, j))
      i = j
      continue
    }

    // 1. Inline code: `...` or ``...``
    if (ch === "`") {
      let ticks = 1
      while (i + ticks < len && text[i + ticks] === "`") ticks += 1
      let search = i + ticks
      let closeIdx = -1
      while (search < len) {
        if (text[search] === "\n" && text[search + 1] === "\n") break
        if (text[search] === "`") {
          let run = 1
          while (search + run < len && text[search + run] === "`") run += 1
          if (run === ticks) {
            closeIdx = search + run
            break
          }
          search += run
          continue
        }
        search += 1
      }
      if (closeIdx !== -1) {
        out += store.addOpaque(text.slice(i, closeIdx))
        stats.protectedBreakdown.inlineCode += 1
        stats.protectedBlocks += 1
        i = closeIdx
        continue
      }
      out += text.slice(i, i + ticks)
      i += ticks
      continue
    }

    // 2. Inline LaTeX: $$...$$ or $...$
    if (ch === "$" && (i === 0 || text[i - 1] !== "\\")) {
      if (text[i + 1] === "$") {
        let search = i + 2
        let closeIdx = -1
        while (search < len - 1) {
          if (text[search] === "\\" && search + 1 < len) {
            search += 2
            continue
          }
          if (text[search] === "$" && text[search + 1] === "$") {
            closeIdx = search + 2
            break
          }
          search += 1
        }
        if (closeIdx !== -1) {
          out += store.addOpaque(text.slice(i, closeIdx))
          stats.protectedBreakdown.latex += 1
          stats.protectedBlocks += 1
          i = closeIdx
          continue
        }
      } else if (i + 1 < len && !/\s/.test(text[i + 1]) && text[i + 1] !== "$") {
        let search = i + 1
        let closeIdx = -1
        while (search < len && text[search] !== "\n") {
          if (text[search] === "\\" && search + 1 < len) {
            search += 2
            continue
          }
          if (
            text[search] === "$" &&
            !/\s/.test(text[search - 1]) &&
            !(search + 1 < len && /[0-9]/.test(text[search + 1]))
          ) {
            closeIdx = search + 1
            break
          }
          search += 1
        }
        if (closeIdx !== -1) {
          const inner = text.slice(i + 1, closeIdx - 1)
          // Extra guard against currency spans like "$100-$200" or "$50"
          const looksLikeCurrencyPair = /^\d[\d,.\s]*$/.test(inner)
          if (!looksLikeCurrencyPair) {
            out += store.addOpaque(text.slice(i, closeIdx))
            stats.protectedBreakdown.latex += 1
            stats.protectedBlocks += 1
            i = closeIdx
            continue
          }
        }
      }
    }

    // 3. Markdown Links & Images: ![alt](url) or [label](url)
    if (ch === "[" || (ch === "!" && text[i + 1] === "[")) {
      const isImage = ch === "!"
      const bracketStart = isImage ? i + 1 : i
      const bracketEnd = scanMarkdownLinkLabel(text, bracketStart)
      if (bracketEnd !== -1 && text[bracketEnd + 1] === "(") {
        const parenEnd = scanMarkdownLinkDestination(text, bracketEnd + 1)
        if (parenEnd !== -1) {
          const rawLabel = text.slice(bracketStart + 1, bracketEnd)
          const destination = text.slice(bracketEnd + 1, parenEnd + 1) // includes (...)
          const polishedLabel = rawLabel ? polishLabel(rawLabel) : rawLabel
          const rebuilt = `${isImage ? "!" : ""}[${polishedLabel}]${destination}`
          out += store.addOpaque(rebuilt)
          stats.protectedBreakdown.markdownLinks += 1
          stats.protectedBlocks += 1
          i = parenEnd + 1
          continue
        }
      }
    }

    // 4. Autolinks, HTML comments, HTML tags
    if (ch === "<") {
      const rest = text.slice(i)
      const autoMatch = rest.match(AUTOLINK_AT_RE)
      if (autoMatch) {
        out += store.addOpaque(autoMatch[0])
        stats.protectedBreakdown.urlsAndEmails += 1
        stats.protectedBlocks += 1
        i += autoMatch[0].length
        continue
      }
      const commentMatch = rest.match(HTML_COMMENT_AT_RE)
      if (commentMatch) {
        out += store.addOpaque(commentMatch[0])
        stats.protectedBreakdown.htmlTags += 1
        stats.protectedBlocks += 1
        i += commentMatch[0].length
        continue
      }
      const tagMatch = rest.match(HTML_TAG_AT_RE)
      if (tagMatch) {
        out += store.addOpaque(tagMatch[0])
        stats.protectedBreakdown.htmlTags += 1
        stats.protectedBlocks += 1
        i += tagMatch[0].length
        continue
      }
    }

    // 5. Bare URLs (http://, https://, ftp://)
    if (
      (ch === "h" || ch === "H" || ch === "f" || ch === "F") &&
      (i === 0 || !/[A-Za-z0-9]/.test(text[i - 1]))
    ) {
      const urlMatch = text.slice(i).match(BARE_URL_AT_RE)
      if (urlMatch) {
        const cleanUrl = trimBareUrlTrailingPunct(urlMatch[0])
        if (cleanUrl.length > 0) {
          out += store.addSpaceable(cleanUrl)
          stats.protectedBreakdown.urlsAndEmails += 1
          stats.protectedBlocks += 1
          i += cleanUrl.length
          continue
        }
      }
    }

    // 6. Email addresses
    if (/[A-Za-z0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9._%+-]/.test(text[i - 1]))) {
      const emailMatch = text.slice(i).match(EMAIL_AT_RE)
      if (emailMatch) {
        out += store.addSpaceable(emailMatch[0])
        stats.protectedBreakdown.urlsAndEmails += 1
        stats.protectedBlocks += 1
        i += emailMatch[0].length
        continue
      }
    }

    out += ch
    i += 1
  }

  return out
}

// ============================================================================
// Typography Rules (Applied on Sentinel-Masked Plain Text)
// ============================================================================

function normalizeFullwidthAlnum(text: string, stats: CjkPolisherStats): string {
  const step1 = text.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\u3000]/g, (ch) => {
    stats.fullwidthNormalized += 1
    if (ch === "\u3000") return " "
    return String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  })
  return step1.replace(/(\d)\uFF0E(\d)/g, (_m, left: string, right: string) => {
    stats.fullwidthNormalized += 1
    return `${left}.${right}`
  })
}

/** Find nearest non-space character before index on the same line */
function prevNonSpaceChar(line: string, idx: number): string {
  for (let i = idx - 1; i >= 0; i--) {
    const ch = line[i]
    if (ch === " " || ch === "\t") continue
    // Skip opaque sentinel payload if encountered
    if (ch === SENTINEL_OPAQUE_END) {
      const start = line.lastIndexOf(SENTINEL_OPAQUE_START, i - 1)
      if (start !== -1) {
        i = start
        continue
      }
    }
    if (ch === SENTINEL_SPACEABLE_END) {
      const start = line.lastIndexOf(SENTINEL_SPACEABLE_START, i - 1)
      if (start !== -1) {
        // Spaceable token is URL/email (ASCII-like)
        return "a"
      }
    }
    return ch
  }
  return ""
}

/** Find nearest non-space character after index on the same line */
function nextNonSpaceChar(line: string, idx: number): string {
  for (let i = idx + 1; i < line.length; i++) {
    const ch = line[i]
    if (ch === " " || ch === "\t") continue
    if (ch === SENTINEL_OPAQUE_START) {
      const end = line.indexOf(SENTINEL_OPAQUE_END, i + 1)
      if (end !== -1) {
        i = end
        continue
      }
    }
    if (ch === SENTINEL_SPACEABLE_START) {
      return "a"
    }
    return ch
  }
  return ""
}

/** Check if the current clause (since start of line or last sentence-ending/colon punct) contains CJK */
function clauseBeforeContainsCjk(line: string, idx: number): boolean {
  for (let i = idx - 1; i >= 0; i--) {
    const ch = line[i]
    if (ch === "。" || ch === "！" || ch === "？" || ch === "：" || ch === "\n") {
      return false
    }
    if (ch === "!" || ch === "?") {
      return false
    }
    if (CJK_CHAR_RE.test(ch)) {
      return true
    }
  }
  return false
}

/** Build a boolean mask marking indices inside protected micro-tokens (decimals, semver, times, thousands, filenames) */
function buildProtectedMicroTokenMask(line: string): Uint8Array {
  const mask = new Uint8Array(line.length)
  const markMatch = (re: RegExp) => {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const start = m.index
      const end = start + m[0].length
      for (let k = start; k < end; k++) mask[k] = 1
    }
  }

  // Ordered list prefix at line start: "1. ", "  12. "
  const listMatch = line.match(/^[ \t]*\d+\.(?=[ \t]|$)/)
  if (listMatch) {
    for (let k = 0; k < listMatch[0].length; k++) mask[k] = 1
  }

  // Semver / IPv4 / multi-dot version numbers: v1.2.3, 192.168.1.1, 16.0.0-beta.1
  markMatch(/\bv?\d+\.\d+(?:\.\d+)+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?\b/g)
  // Decimals: 3.14, 0.5
  markMatch(/\b\d+\.\d+\b/g)
  // Thousands-separated numbers: 1,024 / 1,000,000
  markMatch(/\b\d{1,3}(?:,\d{3})+\b/g)
  // Time & ratios: 14:30, 09:15:00, 16:9
  markMatch(/\b\d{1,4}:\d{1,4}(?::\d{1,4})*\b/g)
  // Filenames, domains & dotted identifiers: next.config.mjs, React.js, foo.bar
  markMatch(/\b[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\b/g)
  // URI schemes (in case protectMarkdownAndCode is disabled): http:, https:, mailto:, data:
  markMatch(/\b(?:https?|ftp|mailto|tel|data|file):/gi)

  return mask
}

function normalizePunctuationInLine(line: string, stats: CjkPolisherStats): string {
  // Fast path: if line has zero CJK ideographs, never touch pure English punctuation
  if (!CJK_CHAR_RE.test(line)) return line

  // Protect Markdown table divider rows (| --- | --- |)
  if (/^[ \t]*\|[ \t:|-]+\|[ \t]*$/.test(line)) return line

  // 1. Context-aware halfwidth parentheses (...) -> （...）
  let working = line.replace(/\(([^()\n]+)\)/g, (match, inner: string, offset: number, full: string) => {
    // Never touch Markdown link destinations if protection was turned off: ](...)
    if (offset > 0 && full[offset - 1] === "]") return match
    // Never touch function calls / identifiers: foo(bar), fn(1)
    if (offset > 0 && /[A-Za-z0-9_$]/.test(full[offset - 1])) return match

    const innerHasCjk = CJK_CHAR_RE.test(inner)
    const prev = prevNonSpaceChar(full, offset)
    const prevIsCjk = CJK_CHAR_RE.test(prev) || CJK_CLOSING_PUNCT_RE.test(prev)

    if (innerHasCjk || prevIsCjk) {
      stats.punctuationFixed += 2
      return `（${inner}）`
    }
    return match
  })

  // 2. Character-level context-aware punctuation: , . ; : ? !
  const mask = buildProtectedMicroTokenMask(working)
  let out = ""
  const len = working.length

  for (let i = 0; i < len; i++) {
    const ch = working[i]

    // Skip sentinel blocks wholesale
    if (ch === SENTINEL_OPAQUE_START) {
      const end = working.indexOf(SENTINEL_OPAQUE_END, i + 1)
      if (end !== -1) {
        out += working.slice(i, end + 1)
        i = end
        continue
      }
    }
    if (ch === SENTINEL_SPACEABLE_START) {
      const end = working.indexOf(SENTINEL_SPACEABLE_END, i + 1)
      if (end !== -1) {
        out += working.slice(i, end + 1)
        i = end
        continue
      }
    }

    if (mask[i] === 1) {
      out += ch
      continue
    }

    if (ch !== "," && ch !== "." && ch !== ";" && ch !== ":" && ch !== "?" && ch !== "!") {
      out += ch
      continue
    }

    const prev = prevNonSpaceChar(working, i)
    const next = nextNonSpaceChar(working, i)
    const prevIsCjk = CJK_CHAR_RE.test(prev) || CJK_CLOSING_PUNCT_RE.test(prev)
    const nextIsCjk = CJK_CHAR_RE.test(next)

    if (ch === ":") {
      // Only convert ':' when preceded by CJK or CJK closing punct (protects "TODO: 说明", "Note: ...")
      // Also allow "# 第1章:快速开始" (preceded by CJK "章")
      if (prevIsCjk) {
        out += "："
        stats.punctuationFixed += 1
        continue
      }
      out += ch
      continue
    }

    if (ch === ".") {
      // Never convert ellipsis ".." / "..."
      if (working[i - 1] === "." || working[i + 1] === ".") {
        out += ch
        continue
      }
      // Never convert hidden filename prefix like ".env" or ".txt" or ".md" when followed by ASCII letters
      if (i + 1 < len && /[A-Za-z0-9_-]/.test(working[i + 1])) {
        out += ch
        continue
      }
      // Never convert known English abbreviations (e.g., i.e., etc., vs., Dr.)
      if (ENGLISH_ABBREV_RE.test(working.slice(0, i))) {
        out += ch
        continue
      }
      if (prevIsCjk || (clauseBeforeContainsCjk(working, i) && (next === "" || nextIsCjk || /[）"'”’」』】\]]/.test(next)))) {
        out += "。"
        stats.punctuationFixed += 1
        continue
      }
      out += ch
      continue
    }

    if (ch === "," || ch === ";") {
      if (prevIsCjk || (nextIsCjk && clauseBeforeContainsCjk(working, i))) {
        out += ch === "," ? "，" : "；"
        stats.punctuationFixed += 1
        continue
      }
      out += ch
      continue
    }

    if (ch === "?" || ch === "!") {
      if (prevIsCjk || (clauseBeforeContainsCjk(working, i) && (next === "" || nextIsCjk || /[）"'”’」』】\]]/.test(next)))) {
        out += ch === "?" ? "？" : "！"
        stats.punctuationFixed += 1
        continue
      }
      out += ch
      continue
    }

    out += ch
  }

  return out
}

function normalizePunctuation(text: string, stats: CjkPolisherStats): string {
  return text
    .split("\n")
    .map((line) => normalizePunctuationInLine(line, stats))
    .join("\n")
}

function normalizeQuotesInLine(line: string, style: QuoteStyle, stats: CjkPolisherStats): string {
  if (style === "none" || !CJK_CHAR_RE.test(line)) return line

  const [openD, closeD, openS, closeS] =
    style === "corner" ? ["「", "」", "『", "』"] : ["“", "”", "‘", "’"]

  // 1. Convert straight double quotes "..." in CJK context
  let working = line.replace(/"([^"\n]+)"/g, (match, inner: string, offset: number, full: string) => {
    const prev = prevNonSpaceChar(full, offset)
    const next = nextNonSpaceChar(full, offset + match.length - 1)
    const nearCjk =
      CJK_CHAR_RE.test(inner) ||
      CJK_CHAR_RE.test(prev) ||
      CJK_CHAR_RE.test(next) ||
      CJK_FULLWIDTH_PUNCT.includes(prev) ||
      CJK_FULLWIDTH_PUNCT.includes(next)
    if (!nearCjk) return match
    stats.punctuationFixed += 2
    return `${openD}${inner}${closeD}`
  })

  // 2. Convert straight single quotes '...' only when inner contains CJK and not an English apostrophe
  working = working.replace(/'([^'\n]+)'/g, (match, inner: string, offset: number, full: string) => {
    const charBefore = offset > 0 ? full[offset - 1] : ""
    const charAfter = offset + match.length < full.length ? full[offset + match.length] : ""
    if (/[A-Za-z]/.test(charBefore) || /[A-Za-z]/.test(charAfter)) return match
    if (!CJK_CHAR_RE.test(inner)) return match
    stats.punctuationFixed += 2
    return `${openS}${inner}${closeS}`
  })

  // 3. Cross-convert between curly and corner quotes when explicitly selected
  if (style === "corner") {
    working = working.replace(/“([^”\n]+)”/g, (_m, inner: string) => {
      stats.punctuationFixed += 2
      return `「${inner}」`
    })
    working = working.replace(/‘([^’\n]+)’/g, (_m, inner: string) => {
      stats.punctuationFixed += 2
      return `『${inner}』`
    })
  } else if (style === "curly") {
    working = working.replace(/「([^」\n]+)」/g, (_m, inner: string) => {
      stats.punctuationFixed += 2
      return `“${inner}”`
    })
    working = working.replace(/『([^』\n]+)』/g, (_m, inner: string) => {
      stats.punctuationFixed += 2
      return `‘${inner}’`
    })
  }

  return working
}

function normalizeQuotes(text: string, style: QuoteStyle, stats: CjkPolisherStats): string {
  if (style === "none") return text
  return text
    .split("\n")
    .map((line) => normalizeQuotesInLine(line, style, stats))
    .join("\n")
}

const CJK_BEFORE_LATIN_RE = new RegExp(`([${CJK_CLASS}])([${LATIN_OR_DIGIT_CLASS}])`, "g")
const LATIN_BEFORE_CJK_RE = new RegExp(`([${LATIN_OR_DIGIT_CLASS}])([${CJK_CLASS}])`, "g")
const UNIT_BEFORE_CJK_RE = new RegExp(`([0-9][%‰℃℉°])([${CJK_CLASS}])`, "g")
const CJK_BEFORE_CURRENCY_RE = new RegExp(`([${CJK_CLASS}])([$€£¥]\\d)`, "g")
const LANG_SYMBOL_BEFORE_CJK_RE = new RegExp(`([A-Za-z][+#]+)([${CJK_CLASS}])`, "g")
const CLOSE_PAREN_BEFORE_CJK_RE = new RegExp(`(\\))([${CJK_CLASS}])`, "g")
const ABBREV_DOT_BEFORE_CJK_RE = new RegExp(
  `((?:e\\.g|i\\.e|etc|vs)\\.)([${CJK_CLASS}])`,
  "gi",
)
const CJK_BEFORE_SPACEABLE_RE = new RegExp(`([${CJK_CLASS}])(${SENTINEL_SPACEABLE_START})`, "g")
const SPACEABLE_BEFORE_CJK_RE = new RegExp(`(${SENTINEL_SPACEABLE_END})([${CJK_CLASS}])`, "g")

function applyPanguSpacing(text: string, stats: CjkPolisherStats): string {
  let out = text

  const addSpace = (re: RegExp) => {
    out = out.replace(re, (_m, left: string, right: string) => {
      stats.spacesAdded += 1
      return `${left} ${right}`
    })
  }

  addSpace(CJK_BEFORE_LATIN_RE)
  addSpace(LATIN_BEFORE_CJK_RE)
  addSpace(UNIT_BEFORE_CJK_RE)
  addSpace(CJK_BEFORE_CURRENCY_RE)
  addSpace(LANG_SYMBOL_BEFORE_CJK_RE)
  addSpace(CLOSE_PAREN_BEFORE_CJK_RE)
  addSpace(ABBREV_DOT_BEFORE_CJK_RE)
  addSpace(CJK_BEFORE_SPACEABLE_RE)
  addSpace(SPACEABLE_BEFORE_CJK_RE)

  return out
}

const SPACES_BETWEEN_CJK_RE = new RegExp(`([${CJK_CLASS}])[ \\t]+(?=[${CJK_CLASS}])`, "g")
const CHAPTER_HEADING_RE = /第[一二三四五六七八九十百千]+[章节条款篇部分]$/

function removeSpacesBetweenCjk(text: string, stats: CjkPolisherStats): string {
  return text.replace(SPACES_BETWEEN_CJK_RE, (match, left: string, offset: number, full: string) => {
    const before = full.slice(Math.max(0, offset - 12), offset + left.length)
    if (CHAPTER_HEADING_RE.test(before)) {
      return match
    }
    stats.spacesRemoved += 1
    return left
  })
}

// Punctuation around which redundant horizontal spaces should be stripped
const FULLWIDTH_STRIP_PUNCT = "，。；：？！、（）《》〈〉【】「」『』“”‘’"
const SPACES_BEFORE_FW_PUNCT_RE = new RegExp(
  `([^\\s#*+>\\-|])[ \\t]+([${FULLWIDTH_STRIP_PUNCT}])`,
  "g",
)
const SPACES_AFTER_FW_PUNCT_RE = new RegExp(
  `([${FULLWIDTH_STRIP_PUNCT}])[ \\t]+([^\\s|])`,
  "g",
)

function removeSpacesAroundFullwidthPunct(text: string, stats: CjkPolisherStats): string {
  // Handle line-by-line so Markdown list markers like "1. 「第一项」" keep the space after "1."
  return text
    .split("\n")
    .map((line) => {
      const listPrefixMatch = line.match(/^([ \t]*(?:(?:#{1,6}|[-*+]|>|\d+[.)])[ \t]+))(.*)$/)
      const prefix = listPrefixMatch ? listPrefixMatch[1] : ""
      let body = listPrefixMatch ? listPrefixMatch[2] : line

      body = body.replace(SPACES_BEFORE_FW_PUNCT_RE, (_m, prev: string, punct: string) => {
        stats.spacesRemoved += 1
        return `${prev}${punct}`
      })
      body = body.replace(SPACES_AFTER_FW_PUNCT_RE, (_m, punct: string, next: string) => {
        stats.spacesRemoved += 1
        return `${punct}${next}`
      })

      return prefix + body
    })
    .join("\n")
}

function trimTrailingSpaces(text: string, stats: CjkPolisherStats): string {
  return text
    .split("\n")
    .map((line) => {
      const trimmed = line.replace(/[ \t]+$/, "")
      if (trimmed.length !== line.length) {
        stats.spacesRemoved += 1
      }
      return trimmed
    })
    .join("\n")
}

function collapseExcessBlankLines(text: string, stats: CjkPolisherStats): string {
  return text.replace(/\n(?:[ \t]*\n){2,}/g, (match) => {
    const newlineCount = (match.match(/\n/g) ?? []).length
    stats.blankLinesCollapsed += Math.max(0, newlineCount - 2)
    return "\n\n"
  })
}

function polishInlineText(
  text: string,
  options: CjkPolisherOptions,
  stats: CjkPolisherStats,
  isNestedLabel = false,
): string {
  const store = createPlaceholderStore()
  let working = options.protectMarkdownAndCode
    ? maskInlineProtectedTokens(text, store, options, stats, (label) =>
        polishInlineText(label, options, stats, true),
      )
    : text

  if (options.convertFullwidthAlnum) {
    working = normalizeFullwidthAlnum(working, stats)
  }
  if (options.normalizePunctuation) {
    working = normalizePunctuation(working, stats)
  }
  if (options.quoteStyle !== "none") {
    working = normalizeQuotes(working, options.quoteStyle, stats)
  }
  if (options.addCjkLatinSpace) {
    working = applyPanguSpacing(working, stats)
  }
  if (options.removeSpacesBetweenCjk) {
    working = removeSpacesBetweenCjk(working, stats)
  }
  if (options.removeSpacesAroundFullwidthPunct) {
    working = removeSpacesAroundFullwidthPunct(working, stats)
  }
  if (!isNestedLabel && options.trimTrailingWhitespace) {
    working = trimTrailingSpaces(working, stats)
  }
  if (!isNestedLabel && options.collapseBlankLines) {
    working = collapseExcessBlankLines(working, stats)
  }

  return options.protectMarkdownAndCode ? store.restore(working) : working
}

// ============================================================================
// Main Entry Point
// ============================================================================

export function polishCjkText(
  input: string,
  partialOptions: Partial<CjkPolisherOptions> = {},
): PolishResult {
  const byteLen = getUtf8ByteLength(input)
  if (byteLen > CJK_POLISHER_LIMITS.maxInputBytes) {
    throw new CjkPolisherError("inputTooLarge")
  }

  const options: CjkPolisherOptions = {
    ...DEFAULT_CJK_POLISHER_OPTIONS,
    ...partialOptions,
  }

  const normalizedInput = input.replace(/\r\n?/g, "\n")
  const stats = createEmptyStats()
  stats.originalChars = normalizedInput.length
  stats.originalLines = normalizedInput === "" ? 0 : normalizedInput.split("\n").length

  if (normalizedInput === "") {
    return {
      output: "",
      normalizedInput: "",
      stats,
      hasChanges: false,
    }
  }

  let output: string

  if (options.protectMarkdownAndCode) {
    const blocks = splitProtectedBlocks(normalizedInput, stats)
    const processedParts = blocks.map((block) => {
      if (block.kind === "protected") return block.value
      const reflowed = options.unwrapPdfLineBreaks
        ? unwrapPdfLines(block.value, options, stats)
        : block.value
      return polishInlineText(reflowed, options, stats)
    })
    output = processedParts.join("\n")
  } else {
    const reflowed = options.unwrapPdfLineBreaks
      ? unwrapPdfLines(normalizedInput, options, stats)
      : normalizedInput
    output = polishInlineText(reflowed, options, stats)
  }

  stats.totalChanges =
    stats.spacesAdded +
    stats.spacesRemoved +
    stats.punctuationFixed +
    stats.lineBreaksUnwrapped +
    stats.hyphensJoined +
    stats.fullwidthNormalized +
    stats.blankLinesCollapsed
  stats.polishedChars = output.length
  stats.polishedLines = output === "" ? 0 : output.split("\n").length

  return {
    output,
    normalizedInput,
    stats,
    hasChanges: output !== normalizedInput,
  }
}

// ============================================================================
// Diff Highlighting Helpers (Built on Top of lib/text-diff.ts)
// ============================================================================

/**
 * Character-level LCS diff for short single-line pairs so users can see exact
 * inserted spaces, deleted spaces, and converted punctuation inline.
 */
export function computeInlineCharDiff(
  oldLine: string,
  newLine: string,
): { oldSpans: InlineDiffSpan[]; newSpans: InlineDiffSpan[] } {
  if (oldLine === newLine) {
    return {
      oldSpans: oldLine ? [{ type: "unchanged", text: oldLine }] : [],
      newSpans: newLine ? [{ type: "unchanged", text: newLine }] : [],
    }
  }

  // Strip common prefix and suffix first (fast O(n) path for typical typography edits)
  let prefixLen = 0
  const minLen = Math.min(oldLine.length, newLine.length)
  while (prefixLen < minLen && oldLine[prefixLen] === newLine[prefixLen]) {
    prefixLen += 1
  }

  let suffixLen = 0
  while (
    suffixLen < minLen - prefixLen &&
    oldLine[oldLine.length - 1 - suffixLen] === newLine[newLine.length - 1 - suffixLen]
  ) {
    suffixLen += 1
  }

  const prefix = oldLine.slice(0, prefixLen)
  const suffix = suffixLen > 0 ? oldLine.slice(oldLine.length - suffixLen) : ""
  const a = Array.from(oldLine.slice(prefixLen, oldLine.length - suffixLen))
  const b = Array.from(newLine.slice(prefixLen, newLine.length - suffixLen))

  // Safety guard for very long lines
  if (
    a.length + b.length > CJK_POLISHER_LIMITS.maxInlineDiffChars ||
    a.length * b.length > 160_000
  ) {
    const oldSpans: InlineDiffSpan[] = []
    const newSpans: InlineDiffSpan[] = []
    if (prefix) {
      oldSpans.push({ type: "unchanged", text: prefix })
      newSpans.push({ type: "unchanged", text: prefix })
    }
    if (a.length > 0) oldSpans.push({ type: "removed", text: a.join("") })
    if (b.length > 0) newSpans.push({ type: "added", text: b.join("") })
    if (suffix) {
      oldSpans.push({ type: "unchanged", text: suffix })
      newSpans.push({ type: "unchanged", text: suffix })
    }
    return { oldSpans, newSpans }
  }

  const m = a.length
  const n = b.length
  const dp = new Int32Array((m + 1) * (n + 1))
  const stride = n + 1

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1
      } else {
        const down = dp[(i + 1) * stride + j]
        const right = dp[i * stride + (j + 1)]
        dp[i * stride + j] = down >= right ? down : right
      }
    }
  }

  const oldSpans: InlineDiffSpan[] = []
  const newSpans: InlineDiffSpan[] = []
  const pushSpan = (target: InlineDiffSpan[], type: InlineDiffSpan["type"], ch: string) => {
    const prev = target[target.length - 1]
    if (prev && prev.type === type) {
      prev.text += ch
    } else {
      target.push({ type, text: ch })
    }
  }

  if (prefix) {
    pushSpan(oldSpans, "unchanged", prefix)
    pushSpan(newSpans, "unchanged", prefix)
  }

  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      pushSpan(oldSpans, "unchanged", a[i])
      pushSpan(newSpans, "unchanged", b[j])
      i += 1
      j += 1
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      pushSpan(oldSpans, "removed", a[i])
      i += 1
    } else {
      pushSpan(newSpans, "added", b[j])
      j += 1
    }
  }
  while (i < m) {
    pushSpan(oldSpans, "removed", a[i])
    i += 1
  }
  while (j < n) {
    pushSpan(newSpans, "added", b[j])
    j += 1
  }

  if (suffix) {
    pushSpan(oldSpans, "unchanged", suffix)
    pushSpan(newSpans, "unchanged", suffix)
  }

  return { oldSpans, newSpans }
}

/**
 * Pairs adjacent removed/added blocks from computeLineDiff into rich diff rows
 * with inline character highlights for modified lines.
 */
export function buildPairedDiffRows(
  oldText: string,
  newText: string,
): { diffLines: DiffLine[]; rows: PairedDiffRow[]; added: number; removed: number; unchanged: number } {
  const diffResult = computeLineDiff(oldText, newText, "precise")
  const diffLines = diffResult.lines
  const rows: PairedDiffRow[] = []

  let oldLineNo = 0
  let newLineNo = 0
  let idx = 0

  while (idx < diffLines.length && rows.length < CJK_POLISHER_LIMITS.maxRenderedDiffLines) {
    const line = diffLines[idx]
    if (line.type === "unchanged") {
      oldLineNo += 1
      newLineNo += 1
      rows.push({
        kind: "unchanged",
        oldLineNumber: oldLineNo,
        newLineNumber: newLineNo,
        oldContent: line.content,
        newContent: line.content,
      })
      idx += 1
      continue
    }

    // Collect contiguous removed then added lines
    const removedChunk: string[] = []
    const addedChunk: string[] = []
    while (idx < diffLines.length && diffLines[idx].type === "removed") {
      removedChunk.push(diffLines[idx].content)
      idx += 1
    }
    while (idx < diffLines.length && diffLines[idx].type === "added") {
      addedChunk.push(diffLines[idx].content)
      idx += 1
    }

    const pairCount = Math.min(removedChunk.length, addedChunk.length)
    for (let k = 0; k < pairCount && rows.length < CJK_POLISHER_LIMITS.maxRenderedDiffLines; k++) {
      oldLineNo += 1
      newLineNo += 1
      const { oldSpans, newSpans } = computeInlineCharDiff(removedChunk[k], addedChunk[k])
      rows.push({
        kind: "modified",
        oldLineNumber: oldLineNo,
        newLineNumber: newLineNo,
        oldContent: removedChunk[k],
        newContent: addedChunk[k],
        oldSpans,
        newSpans,
      })
    }
    for (let k = pairCount; k < removedChunk.length && rows.length < CJK_POLISHER_LIMITS.maxRenderedDiffLines; k++) {
      oldLineNo += 1
      rows.push({
        kind: "removed",
        oldLineNumber: oldLineNo,
        newLineNumber: null,
        oldContent: removedChunk[k],
      })
    }
    for (let k = pairCount; k < addedChunk.length && rows.length < CJK_POLISHER_LIMITS.maxRenderedDiffLines; k++) {
      newLineNo += 1
      rows.push({
        kind: "added",
        oldLineNumber: null,
        newLineNumber: newLineNo,
        newContent: addedChunk[k],
      })
    }
  }

  return {
    diffLines,
    rows,
    added: diffResult.added,
    removed: diffResult.removed,
    unchanged: diffResult.unchanged,
  }
}
