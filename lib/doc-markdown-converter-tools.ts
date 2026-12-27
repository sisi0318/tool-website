import DOMPurify from "dompurify"
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IFontAttributesProperties,
  type ParagraphChild,
} from "docx"
import { zlibSync } from "fflate"
import mammoth from "mammoth"
import { marked, type Token, type Tokens } from "marked"
import TurndownService from "turndown"
import { crc32 } from "./compression-files"
import { createZip, type ZipSource } from "./zip-tools"

export const DOC_MARKDOWN_LIMITS = {
  maxDocxBytes: 32 * 1024 * 1024,
  maxExtractedImages: 200,
  maxTotalImageBytes: 96 * 1024 * 1024,
  maxHtmlChars: 4 * 1024 * 1024,
  maxMarkdownChars: 2 * 1024 * 1024,
  largeInlineBase64WarnBytes: 256 * 1024,
} as const

export type DocMarkdownErrorCode =
  | "emptyInput"
  | "legacyDocUnsupported"
  | "invalidDocx"
  | "docxTooLarge"
  | "htmlTooLarge"
  | "markdownTooLarge"
  | "tooManyImages"
  | "imagesTooLarge"
  | "docxConvertFailed"
  | "docxBuildFailed"
  | "zipBuildFailed"

export class DocMarkdownError extends Error {
  constructor(
    public readonly code: DocMarkdownErrorCode,
    public readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "DocMarkdownError"
  }
}

export type MarkdownHeadingStyle = "atx" | "setext"
export type MarkdownBulletMarker = "-" | "*"
export type MarkdownCodeFence = "```" | "~~~"
export type DocxImageMode = "relative" | "base64" | "remove"
export type DocxFontPreset = "cjk-sans" | "cjk-serif" | "latin-clean"

export interface HtmlToMarkdownOptions {
  headingStyle: MarkdownHeadingStyle
  bulletListMarker: MarkdownBulletMarker
  fence: MarkdownCodeFence
  keepImages: boolean
  keepLinks: boolean
}

export const DEFAULT_HTML_TO_MARKDOWN_OPTIONS: HtmlToMarkdownOptions = {
  headingStyle: "atx",
  bulletListMarker: "-",
  fence: "```",
  keepImages: true,
  keepLinks: true,
}

export interface DocxWarning {
  type: "warning" | "error" | string
  message: string
}

export interface ExtractedDocxImage {
  id: string
  filename: string
  path: string
  mimeType: string
  extension: string
  bytes: Uint8Array<ArrayBuffer>
  size: number
  alt: string
  previewable: boolean
}

export interface DocxConversionResult {
  fileName: string
  baseName: string
  rawHtml: string
  cleanHtml: string
  markdown: string
  images: ExtractedDocxImage[]
  totalImageBytes: number
  warnings: DocxWarning[]
}

export interface RichHtmlConversionResult {
  cleanHtml: string
  previewHtml: string
  markdown: string
  rawBytes: number
  cleanBytes: number
  strippedStats: {
    removedScriptsOrActive: number
    removedStylesOrAttrs: number
  }
}

export interface MarkdownToDocxOptions {
  title: string
  author: string
  includePageNumbers: boolean
  fontPreset: DocxFontPreset
  baseFontSizePt: number
}

export const DEFAULT_MARKDOWN_TO_DOCX_OPTIONS: MarkdownToDocxOptions = {
  title: "",
  author: "",
  includePageNumbers: true,
  fontPreset: "cjk-sans",
  baseFontSizePt: 11,
}

export interface MarkdownToDocxStats {
  headings: number
  paragraphs: number
  tables: number
  codeBlocks: number
  listItems: number
  links: number
  byteLength: number
}

export interface MarkdownToDocxResult {
  bytes: Uint8Array<ArrayBuffer>
  filename: string
  stats: MarkdownToDocxStats
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const

const ACTIVE_FORBIDDEN_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "button",
  "textarea",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "noscript",
  "template",
  "svg",
  "math",
]

const PREVIEW_FORBIDDEN_TAGS = [...ACTIVE_FORBIDDEN_TAGS, "input"]

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/x-ms-bmp": "bmp",
  "image/svg+xml": "svg",
  "image/tiff": "tif",
  "image/x-emf": "emf",
  "image/emf": "emf",
  "image/x-wmf": "wmf",
  "image/wmf": "wmf",
  "image/avif": "avif",
}

const PREVIEWABLE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/x-ms-bmp",
  "image/avif",
])

const FONT_PRESETS: Record<DocxFontPreset, IFontAttributesProperties> = {
  "cjk-sans": {
    ascii: "Segoe UI",
    hAnsi: "Segoe UI",
    eastAsia: "Microsoft YaHei",
    cs: "Segoe UI",
  },
  "cjk-serif": {
    ascii: "Georgia",
    hAnsi: "Georgia",
    eastAsia: "SimSun",
    cs: "Georgia",
  },
  "latin-clean": {
    ascii: "Calibri",
    hAnsi: "Calibri",
    eastAsia: "DengXian",
    cs: "Calibri",
  },
}

const CODE_FONT: IFontAttributesProperties = {
  ascii: "Consolas",
  hAnsi: "Consolas",
  eastAsia: "Microsoft YaHei",
  cs: "Consolas",
}

const HEADING_LEVELS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const

const HEADING_SIZES_HALF_PT = [36, 30, 26, 24, 22, 21] as const

const DOC_XML_ILLEGAL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFE\uFFFF]/g

function stripXmlIllegalChars(text: string): string {
  return text.replace(DOC_XML_ILLEGAL_CHARS, "")
}

export function sanitizeBaseFilename(name: string, fallback = "document"): string {
  const withoutExt = name.replace(/\.(docx|doc|md|markdown|html|htm|txt)$/i, "")
  const cleaned = withoutExt
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return cleaned.slice(0, 80) || fallback
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")
  }
  const chunkSize = 0x8000
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    chunks.push(String.fromCharCode(...slice))
  }
  return btoa(chunks.join(""))
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64")
    const out = new Uint8Array(new ArrayBuffer(buf.length))
    out.set(buf)
    return out
  }
  const binary = atob(base64)
  const out = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function imageToDataUrl(image: Pick<ExtractedDocxImage, "mimeType" | "bytes">): string {
  return `data:${image.mimeType};base64,${bytesToBase64(image.bytes)}`
}

export function sniffImageExtension(bytes: Uint8Array, contentType?: string): { mimeType: string; extension: string } {
  const normalizedMime = (contentType ?? "").split(";")[0].trim().toLowerCase()
  if (normalizedMime && MIME_TO_EXTENSION[normalizedMime]) {
    return { mimeType: normalizedMime, extension: MIME_TO_EXTENSION[normalizedMime] }
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mimeType: "image/png", extension: "png" }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" }
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { mimeType: "image/gif", extension: "gif" }
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mimeType: "image/webp", extension: "webp" }
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mimeType: "image/bmp", extension: "bmp" }
  }
  return {
    mimeType: normalizedMime || "application/octet-stream",
    extension: "bin",
  }
}

export function isLegacyDocBytes(bytes: Uint8Array): boolean {
  if (bytes.length < OLE2_MAGIC.length) return false
  for (let i = 0; i < OLE2_MAGIC.length; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false
  }
  return true
}

export function isZipMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  )
}

export function validateDocxBytes(bytes: Uint8Array, fileName?: string): void {
  if (!bytes || bytes.byteLength === 0) {
    throw new DocMarkdownError("emptyInput")
  }
  if (bytes.byteLength > DOC_MARKDOWN_LIMITS.maxDocxBytes) {
    throw new DocMarkdownError("docxTooLarge", `${bytes.byteLength}`)
  }
  const lowerName = (fileName ?? "").trim().toLowerCase()
  if (isLegacyDocBytes(bytes) || (lowerName.endsWith(".doc") && !isZipMagicBytes(bytes))) {
    throw new DocMarkdownError("legacyDocUnsupported")
  }
  if (!isZipMagicBytes(bytes)) {
    throw new DocMarkdownError("invalidDocx")
  }
}

function toOwnedUint8Array(input: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  if (input instanceof ArrayBuffer) {
    const out = new Uint8Array(new ArrayBuffer(input.byteLength))
    out.set(new Uint8Array(input))
    return out
  }
  const view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  const out = new Uint8Array(new ArrayBuffer(view.byteLength))
  out.set(view)
  return out
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, "\"")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim()
  if (!trimmed) return false
  if (trimmed.startsWith("#") || trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return true
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
  } catch {
    return false
  }
}

function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim()
  if (!trimmed) return false
  if (/^images\/[a-z0-9._-]+$/i.test(trimmed)) return true
  if (trimmed.startsWith("blob:")) return true
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

function canUseDomPurify(): boolean {
  return typeof window !== "undefined" && typeof DOMPurify.sanitize === "function"
}

export function sanitizePreviewHtml(html: string): string {
  if (!html || !canUseDomPurify()) return ""
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: PREVIEW_FORBIDDEN_TAGS,
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: false,
  })
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export function buildDocxPreviewHtmlWithUrls(
  cleanHtml: string,
  imageUrlMap: ReadonlyMap<string, string>,
): string {
  if (!cleanHtml) return ""
  // Sanitize FIRST so untrusted markup, scripts, event handlers, and attacker-supplied blob: URIs
  // are completely stripped before substituting our locally generated trusted blob: URLs.
  const safeHtml = sanitizePreviewHtml(cleanHtml)
  if (imageUrlMap.size === 0) return safeHtml
  return safeHtml.replace(
    /(<img\b[^>]*\bsrc=")(images\/[^"]+)(")/gi,
    (_full, prefix: string, path: string, suffix: string) => {
      const url = imageUrlMap.get(path)
      if (url && url.startsWith("blob:")) {
        return `${prefix}${escapeHtmlAttr(url)}${suffix}`
      }
      return `${prefix}${path}${suffix}`
    },
  )
}

export function detectIncomingTextKind(text: string): "html" | "markdown" {
  const trimmed = text.trim()
  if (!trimmed) return "markdown"
  if (/^(?:<!doctype\s+html|<html\b|<body\b|<div\b|<p\b|<table\b|<h[1-6]\b|<ul\b|<ol\b|<section\b|<article\b|<blockquote\b|<pre\b)/i.test(trimmed)) {
    return "html"
  }
  if (/<(p|div|h[1-6]|table|thead|tbody|tr|td|th|ul|ol|li|blockquote|pre|strong|em|a|span)\b[^>]*>[\s\S]*<\/\1>/i.test(trimmed)) {
    return "html"
  }
  return "markdown"
}

function extractAlignmentFromElement(el: Element): "left" | "center" | "right" | null {
  const alignAttr = (el.getAttribute("align") ?? "").trim().toLowerCase()
  if (alignAttr === "left" || alignAttr === "center" || alignAttr === "right") {
    return alignAttr
  }
  const style = (el.getAttribute("style") ?? "").toLowerCase()
  const match = style.match(/text-align\s*:\s*(left|center|right|start|end)/)
  if (match) {
    const val = match[1]
    if (val === "center" || val === "right" || val === "left") return val
    if (val === "start") return "left"
    if (val === "end") return "right"
  }
  return null
}

function extractLanguageFromElement(el: Element): string {
  const className = el.getAttribute("class") ?? ""
  const match = className.match(/(?:^|\s)(?:language-|lang-|highlight-source-)([a-z0-9_+#.-]+)/i)
  if (match) return match[1].toLowerCase()
  const dataLang = el.getAttribute("data-language") ?? el.getAttribute("data-lang") ?? ""
  if (/^[a-z0-9_+#.-]+$/i.test(dataLang.trim())) return dataLang.trim().toLowerCase()
  return ""
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode
  if (!parent) return
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el)
  }
  parent.removeChild(el)
}

/**
 * Cleans untrusted or office-suite HTML (Word / Feishu / Notion / WeChat / web clipboard)
 * into clean, XSS-free semantic HTML while preserving semantic bold/italic/strikethrough,
 * table column alignment, code languages, and task-list checkboxes.
 */
export function cleanRichHtml(rawHtml: string): {
  cleanHtml: string
  previewHtml: string
  removedScriptsOrActive: number
  removedStylesOrAttrs: number
} {
  if (!rawHtml.trim()) {
    return {
      cleanHtml: "",
      previewHtml: "",
      removedScriptsOrActive: 0,
      removedStylesOrAttrs: 0,
    }
  }

  // Strip Word/Office conditional comments and XML processing instructions before sanitizing.
  const withoutComments = rawHtml
    .replace(/<!--\[if[\s\S]*?endif\]-->/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:o|w|v|m|st1):[^>]*>/gi, "")

  let removedScriptsOrActive = 0
  let removedStylesOrAttrs = 0

  if (!canUseDomPurify() || typeof DOMParser === "undefined") {
    return {
      cleanHtml: "",
      previewHtml: "",
      removedScriptsOrActive,
      removedStylesOrAttrs,
    }
  }

  // Count rough active tags & inline style attributes in raw input for transparent user feedback.
  removedScriptsOrActive = (
    withoutComments.match(/<(?:script|style|iframe|object|embed|form|meta|link)\b/gi) ?? []
  ).length
  removedStylesOrAttrs = (
    withoutComments.match(/\s(?:style|class|data-[a-z0-9-]+|on[a-z]+|bgcolor|color|face)\s*=/gi) ?? []
  ).length

  // Stage 1: DOMPurify neutralizes all scripts, event handlers, dangerous URIs, and active embeds.
  // Keep `style`, `class`, `data-language`, `data-lang`, `align`, `input` briefly only on an inert DOM
  // so we can translate semantic office styles (e.g. font-weight:700, text-align:center, language-ts)
  // before stripping all presentational attributes in Stage 2.
  const stage1 = DOMPurify.sanitize(withoutComments, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ACTIVE_FORBIDDEN_TAGS,
    ALLOW_DATA_ATTR: true,
  })

  const doc = new DOMParser().parseFromString(stage1, "text/html")
  const body = doc.body

  // Promote semantic styles on <span>/<font> (common in Feishu, Google Docs, WeChat, Notion)
  // into real semantic tags before unwrapping.
  const spanCandidates = Array.from(body.querySelectorAll("span, font"))
  for (const el of spanCandidates) {
    const style = (el.getAttribute("style") ?? "").toLowerCase()
    const isBold =
      /font-weight\s*:\s*(?:bold|[6-9]00)/.test(style) && !el.closest("strong, b, h1, h2, h3, h4, h5, h6")
    const isItalic = /font-style\s*:\s*italic/.test(style) && !el.closest("em, i")
    const isStrike = /text-decoration(?:-line)?\s*:[^;]*line-through/.test(style) && !el.closest("del, s, strike")
    const isMono =
      /font-family\s*:[^;]*(?:monospace|consolas|menlo|courier|fira\s*code|jetbrains\s*mono)/i.test(style) &&
      !el.closest("code, pre")

    if (isBold || isItalic || isStrike || isMono) {
      let inner: Node[] = Array.from(el.childNodes)
      const wrapWith = (tag: string) => {
        const wrapper = doc.createElement(tag)
        for (const child of inner) wrapper.appendChild(child)
        inner = [wrapper]
      }
      if (isMono) wrapWith("code")
      if (isStrike) wrapWith("del")
      if (isItalic) wrapWith("em")
      if (isBold) wrapWith("strong")
      for (const node of inner) {
        el.parentNode?.insertBefore(node, el)
      }
      el.remove()
    }
  }

  // Normalize table cell alignment and strip empty layout wrappers.
  for (const cell of Array.from(body.querySelectorAll("th, td"))) {
    const align = extractAlignmentFromElement(cell)
    if (align) {
      cell.setAttribute("align", align)
    } else {
      cell.removeAttribute("align")
    }
  }

  // Preserve code block language class in canonical `language-xxx` form.
  for (const pre of Array.from(body.querySelectorAll("pre"))) {
    const code = pre.querySelector("code")
    const lang = extractLanguageFromElement(code ?? pre) || extractLanguageFromElement(pre)
    if (code && lang) {
      code.setAttribute("class", `language-${lang}`)
    } else if (!code && lang) {
      const codeEl = doc.createElement("code")
      codeEl.setAttribute("class", `language-${lang}`)
      while (pre.firstChild) codeEl.appendChild(pre.firstChild)
      pre.appendChild(codeEl)
    }
  }

  // Keep only checkbox inputs (for GFM task lists); remove all other <input> elements.
  for (const input of Array.from(body.querySelectorAll("input"))) {
    const type = (input.getAttribute("type") ?? "").toLowerCase()
    if (type !== "checkbox") {
      input.remove()
    } else {
      const checked = input.hasAttribute("checked") || (input as HTMLInputElement).checked
      const li = input.closest("li")
      if (li) {
        li.setAttribute("data-task-checked", checked ? "true" : "false")
      }
      input.remove()
    }
  }

  // Remove empty Word/TOC bookmark anchors like <a id="_Toc123"></a>
  for (const a of Array.from(body.querySelectorAll("a"))) {
    const href = a.getAttribute("href")
    if (!href) {
      if (!a.textContent?.trim() && !a.querySelector("img")) {
        a.remove()
      } else {
        unwrapElement(a)
      }
    } else if (!isSafeHref(href)) {
      unwrapElement(a)
    }
  }

  // Remove unsafe images
  for (const img of Array.from(body.querySelectorAll("img"))) {
    const src = img.getAttribute("src") ?? ""
    if (!isSafeImageSrc(src)) {
      img.remove()
    }
  }

  // Unwrap presentational containers that add noise in rich clipboard pastes.
  const unwrapSelectors = ["span", "font", "section", "article", "header", "footer", "main", "aside", "div"]
  for (const selector of unwrapSelectors) {
    const nodes = Array.from(body.querySelectorAll(selector)).reverse()
    for (const el of nodes) {
      if (selector === "div") {
        // Keep block boundary for <div> that directly contains text/inline nodes by turning into <p>
        const hasBlockChild = Array.from(el.children).some((child) =>
          /^(P|DIV|H[1-6]|UL|OL|LI|TABLE|PRE|BLOCKQUOTE|HR)$/i.test(child.tagName),
        )
        if (!hasBlockChild && (el.textContent?.trim() || el.querySelector("img"))) {
          const p = doc.createElement("p")
          while (el.firstChild) p.appendChild(el.firstChild)
          el.parentNode?.replaceChild(p, el)
          continue
        }
      }
      unwrapElement(el)
    }
  }

  // Strip all remaining noisy attributes, preserving only strictly semantic attributes.
  for (const el of Array.from(body.querySelectorAll("*"))) {
    const tag = el.tagName.toLowerCase()
    const attrs = Array.from(el.attributes)
    for (const attr of attrs) {
      const name = attr.name.toLowerCase()
      const keep =
        (tag === "a" && (name === "href" || name === "title")) ||
        (tag === "img" && (name === "src" || name === "alt" || name === "title")) ||
        ((tag === "th" || tag === "td") && (name === "align" || name === "colspan" || name === "rowspan")) ||
        (tag === "ol" && name === "start") ||
        (tag === "code" && name === "class" && /^language-[a-z0-9_+#.-]+$/i.test(attr.value)) ||
        (tag === "li" && name === "data-task-checked" && (attr.value === "true" || attr.value === "false"))
      if (!keep) {
        el.removeAttribute(attr.name)
      }
    }
  }

  // Remove empty paragraphs left over from office spacing hacks (<p>&nbsp;</p>)
  for (const p of Array.from(body.querySelectorAll("p"))) {
    const text = (p.textContent ?? "").replace(/\u00a0/g, "").trim()
    if (!text && !p.querySelector("img, br, hr")) {
      p.remove()
    }
  }

  const intermediateHtml = body.innerHTML.trim()

  // Stage 2: Final strict DOMPurify pass for clean HTML output.
  // Internal `cleanHtmlWithTasks` retains only the whitelisted `data-task-checked` attribute for Turndown;
  // user-facing `previewHtml` / `cleanHtml` strips all `data-*` attributes via `sanitizePreviewHtml`.
  const cleanHtmlWithTasks = DOMPurify.sanitize(intermediateHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: PREVIEW_FORBIDDEN_TAGS,
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: true,
  }).trim()

  const previewHtml = sanitizePreviewHtml(cleanHtmlWithTasks)
  // User-facing clean HTML also strips our internal data-task-checked attribute (keeping semantic HTML pure)
  const cleanHtml = previewHtml

  return {
    cleanHtml: cleanHtmlWithTasks,
    previewHtml: cleanHtml,
    removedScriptsOrActive,
    removedStylesOrAttrs,
  }
}

function escapeTableCellMarkdown(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1))
    .join("<br>")
    .replace(/\|/g, "\\|")
    .trim()
}

function alignmentDivider(align: string | null): string {
  if (align === "left") return ":---"
  if (align === "center") return ":---:"
  if (align === "right") return "---:"
  return "---"
}

function createGfmTurndownService(options: HtmlToMarkdownOptions): TurndownService {
  const service = new TurndownService({
    headingStyle: options.headingStyle,
    bulletListMarker: options.bulletListMarker,
    codeBlockStyle: "fenced",
    fence: options.fence,
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
  })

  // Strikethrough (<del>, <s>, <strike>)
  service.addRule("gfmStrikethrough", {
    filter(node) {
      return node.nodeName === "DEL" || node.nodeName === "S" || node.nodeName === "STRIKE"
    },
    replacement(content) {
      const trimmed = content.trim()
      return trimmed ? `~~${trimmed}~~` : ""
    },
  })

  // Fenced code blocks with language preservation and dynamic fence sizing
  service.addRule("gfmFencedCodeBlock", {
    filter(node) {
      return (
        node.nodeName === "PRE" &&
        Boolean(node.firstChild && node.firstChild.nodeName === "CODE")
      )
    },
    replacement(_content, node) {
      const codeNode = node.firstChild as Element
      const className = codeNode.getAttribute("class") ?? ""
      const langMatch = className.match(/language-([a-z0-9_+#.-]+)/i)
      const lang = langMatch ? langMatch[1] : ""
      const code = (codeNode.textContent ?? "").replace(/\n$/, "")
      const fenceChar = options.fence[0]
      let fenceSize = 3
      const fenceRegex = new RegExp(`^${fenceChar}{3,}`, "gm")
      let match: RegExpExecArray | null
      while ((match = fenceRegex.exec(code)) !== null) {
        if (match[0].length >= fenceSize) fenceSize = match[0].length + 1
      }
      const fence = fenceChar.repeat(fenceSize)
      return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`
    },
  })

  // GFM Task list items (marked via data-task-checked by cleanRichHtml)
  service.addRule("gfmTaskListItem", {
    filter(node) {
      return (
        node.nodeName === "LI" &&
        ((node as Element).getAttribute("data-task-checked") === "true" ||
          (node as Element).getAttribute("data-task-checked") === "false")
      )
    },
    replacement(content, node) {
      const checked = (node as Element).getAttribute("data-task-checked") === "true"
      const normalized = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "\n")
        .replace(/\n/gm, "\n    ")
      const prefix = `${options.bulletListMarker} [${checked ? "x" : " "}] `
      return `${prefix}${normalized}${node.nextSibling && !/\n$/.test(normalized) ? "\n" : ""}`
    },
  })

  // Images toggle & safe alt escaping
  service.addRule("configurableImages", {
    filter: "img",
    replacement(_content, node) {
      if (!options.keepImages) return ""
      const el = node as Element
      const src = (el.getAttribute("src") ?? "").trim()
      if (!src) return ""
      const alt = (el.getAttribute("alt") ?? "")
        .replace(/[\r\n]+/g, " ")
        .replace(/\[/g, "\\[")
        .replace(/\]/g, "\\]")
        .trim()
      const title = (el.getAttribute("title") ?? "").replace(/"/g, '\\"').trim()
      return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`
    },
  })

  // Links toggle & empty bookmark cleanup
  service.addRule("configurableLinks", {
    filter(node) {
      return node.nodeName === "A"
    },
    replacement(content, node) {
      const el = node as Element
      const href = (el.getAttribute("href") ?? "").trim()
      if (!href || !options.keepLinks || !isSafeHref(href)) {
        return content
      }
      const label = content.trim()
      if (!label) return ""
      const title = (el.getAttribute("title") ?? "").replace(/"/g, '\\"').trim()
      return title ? `[${label}](${href} "${title}")` : `[${label}](${href})`
    },
  })

  // GFM Tables (handles Word/mammoth tables without <thead>, column alignment, and pipe escaping)
  service.addRule("gfmTable", {
    filter: "table",
    replacement(_content, node) {
      const table = node as HTMLTableElement
      const allRows = Array.from(table.querySelectorAll("tr")).filter(
        (tr) => tr.closest("table") === table,
      )
      if (allRows.length === 0) return ""

      const matrix: string[][] = []
      const alignments: Array<string | null> = []

      for (const tr of allRows) {
        const cells = Array.from(tr.children).filter(
          (child) => child.tagName === "TH" || child.tagName === "TD",
        )
        if (cells.length === 0) continue

        const rowValues: string[] = []
        let colIdx = 0
        for (const cell of cells) {
          const align = cell.getAttribute("align")?.toLowerCase() ?? null
          if ((align === "left" || align === "center" || align === "right") && !alignments[colIdx]) {
            alignments[colIdx] = align
          }
          const cellMarkdown = service.turndown(cell.innerHTML)
          const formatted = escapeTableCellMarkdown(cellMarkdown)
          const colspan = Math.max(1, Math.min(12, Number.parseInt(cell.getAttribute("colspan") ?? "1", 10) || 1))
          rowValues.push(formatted)
          for (let c = 1; c < colspan; c++) {
            rowValues.push("")
          }
          colIdx += colspan
        }
        matrix.push(rowValues)
      }

      const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0)
      if (colCount === 0) return ""

      const padded = matrix.map((row) => {
        const copy = row.slice()
        while (copy.length < colCount) copy.push("")
        return copy
      })

      const header = padded[0]
      const bodyRows = padded.slice(1)
      const divider = Array.from({ length: colCount }, (_, i) => alignmentDivider(alignments[i] ?? null))

      const lines = [
        `| ${header.join(" | ")} |`,
        `| ${divider.join(" | ")} |`,
        ...bodyRows.map((row) => `| ${row.join(" | ")} |`),
      ]
      return `\n\n${lines.join("\n")}\n\n`
    },
  })

  return service
}

function normalizeMarkdownOutput(md: string): string {
  return md
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function convertCleanHtmlToMarkdown(
  cleanHtml: string,
  options: Partial<HtmlToMarkdownOptions> = {},
): string {
  if (!cleanHtml.trim()) return ""
  const resolved: HtmlToMarkdownOptions = {
    ...DEFAULT_HTML_TO_MARKDOWN_OPTIONS,
    ...options,
  }
  const service = createGfmTurndownService(resolved)
  return normalizeMarkdownOutput(service.turndown(cleanHtml))
}

export function convertRichHtmlToMarkdown(
  rawHtml: string,
  options: Partial<HtmlToMarkdownOptions> = {},
): RichHtmlConversionResult {
  if (!rawHtml.trim()) {
    throw new DocMarkdownError("emptyInput")
  }
  if (rawHtml.length > DOC_MARKDOWN_LIMITS.maxHtmlChars) {
    throw new DocMarkdownError("htmlTooLarge", `${rawHtml.length}`)
  }
  const cleaned = cleanRichHtml(rawHtml)
  const markdown = convertCleanHtmlToMarkdown(cleaned.cleanHtml, options)
  const encoder = new TextEncoder()
  return {
    cleanHtml: cleaned.previewHtml,
    previewHtml: cleaned.previewHtml,
    markdown,
    rawBytes: encoder.encode(rawHtml).byteLength,
    cleanBytes: encoder.encode(cleaned.previewHtml).byteLength,
    strippedStats: {
      removedScriptsOrActive: cleaned.removedScriptsOrActive,
      removedStylesOrAttrs: cleaned.removedStylesOrAttrs,
    },
  }
}

export function renderDocxMarkdownForImageMode(
  cleanHtmlWithRelativeImages: string,
  images: readonly ExtractedDocxImage[],
  imageMode: DocxImageMode,
  options: Partial<Omit<HtmlToMarkdownOptions, "keepImages">> = {},
): string {
  if (imageMode === "remove") {
    return convertCleanHtmlToMarkdown(cleanHtmlWithRelativeImages, {
      ...options,
      keepImages: false,
    })
  }

  let htmlToConvert = cleanHtmlWithRelativeImages
  if (imageMode === "base64" && images.length > 0) {
    const map = new Map<string, string>()
    for (const img of images) {
      map.set(img.path, imageToDataUrl(img))
    }
    htmlToConvert = cleanHtmlWithRelativeImages.replace(
      /(<img\b[^>]*\bsrc=")(images\/[^"]+)(")/gi,
      (_full, prefix: string, path: string, suffix: string) => {
        const dataUrl = map.get(path)
        return dataUrl ? `${prefix}${dataUrl}${suffix}` : `${prefix}${path}${suffix}`
      },
    )
  }

  return convertCleanHtmlToMarkdown(htmlToConvert, {
    ...options,
    keepImages: true,
  })
}

export async function convertDocxToMarkdown(
  inputBytes: Uint8Array | ArrayBuffer,
  options: {
    fileName?: string
    imageMode?: DocxImageMode
    markdownOptions?: Partial<Omit<HtmlToMarkdownOptions, "keepImages">>
  } = {},
): Promise<DocxConversionResult> {
  const bytes = toOwnedUint8Array(inputBytes)
  const fileName = options.fileName || "document.docx"
  validateDocxBytes(bytes, fileName)

  const extractedImages: ExtractedDocxImage[] = []
  let totalImageBytes = 0

  const mammothInput = {
    arrayBuffer: bytes.buffer,
    ...(typeof Buffer !== "undefined" ? { buffer: Buffer.from(bytes) } : {}),
  } as Parameters<typeof mammoth.convertToHtml>[0]

  let mammothResult: Awaited<ReturnType<typeof mammoth.convertToHtml>>
  try {
    mammothResult = await mammoth.convertToHtml(mammothInput, {
      styleMap: [
        "p[style-name='Quote'] => blockquote:fresh",
        "p[style-name='Intense Quote'] => blockquote:fresh",
        "p[style-name='CodeBlock'] => pre > code:fresh",
      ],
      convertImage: mammoth.images.imgElement(async (image) => {
        if (extractedImages.length >= DOC_MARKDOWN_LIMITS.maxExtractedImages) {
          throw new DocMarkdownError("tooManyImages")
        }
        const raw = await image.readAsArrayBuffer()
        const imgBytes = toOwnedUint8Array(raw as ArrayBuffer | ArrayBufferView)
        totalImageBytes += imgBytes.byteLength
        if (totalImageBytes > DOC_MARKDOWN_LIMITS.maxTotalImageBytes) {
          throw new DocMarkdownError("imagesTooLarge")
        }
        const { mimeType, extension } = sniffImageExtension(imgBytes, image.contentType)
        const index = extractedImages.length + 1
        const id = `image-${String(index).padStart(3, "0")}`
        const filename = `${id}.${extension}`
        const path = `images/${filename}`
        const alt = (image as unknown as { altText?: string }).altText ?? ""
        extractedImages.push({
          id,
          filename,
          path,
          mimeType,
          extension,
          bytes: imgBytes,
          size: imgBytes.byteLength,
          alt,
          previewable: PREVIEWABLE_IMAGE_MIMES.has(mimeType),
        })
        return { src: path }
      }),
    })
  } catch (error) {
    if (error instanceof DocMarkdownError) throw error
    const msg = error instanceof Error ? error.message : String(error)
    if (/central directory|zip|corrupt|word\/document\.xml|end of data/i.test(msg)) {
      throw new DocMarkdownError("invalidDocx", msg)
    }
    throw new DocMarkdownError("docxConvertFailed", msg)
  }

  const cleaned = cleanRichHtml(mammothResult.value)
  const imageMode = options.imageMode ?? "relative"
  const markdown = renderDocxMarkdownForImageMode(
    cleaned.cleanHtml,
    extractedImages,
    imageMode,
    options.markdownOptions,
  )

  return {
    fileName,
    baseName: sanitizeBaseFilename(fileName),
    rawHtml: mammothResult.value,
    cleanHtml: cleaned.previewHtml,
    markdown,
    images: extractedImages,
    totalImageBytes,
    warnings: mammothResult.messages.map((m) => ({
      type: m.type,
      message: m.message,
    })),
  }
}

export async function buildDocxMarkdownZip(
  markdown: string,
  images: readonly ExtractedDocxImage[],
  baseName = "document",
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const safeBase = sanitizeBaseFilename(baseName, "document")
  const mdBytes = toOwnedUint8Array(new TextEncoder().encode(markdown))
  const sources: ZipSource[] = [
    { name: `${safeBase}.md`, data: mdBytes },
    ...images.map((img) => ({
      name: img.path,
      data: img.bytes,
    })),
  ]
  try {
    return await createZip(sources, { level: 6, signal })
  } catch (error) {
    throw new DocMarkdownError(
      "zipBuildFailed",
      error instanceof Error ? error.message : String(error),
    )
  }
}

// ---------------------------------------------------------------------------
// Tab 3: Markdown -> Formatted Word (.docx)
// ---------------------------------------------------------------------------

interface InlineStyleContext {
  bold?: boolean
  italics?: boolean
  strike?: boolean
  code?: boolean
  color?: string
  font: IFontAttributesProperties
  sizeHalfPt: number
  stats: MarkdownToDocxStats
}

function buildTextRun(text: string, ctx: InlineStyleContext): TextRun {
  const safeText = stripXmlIllegalChars(text)
  if (ctx.code) {
    return new TextRun({
      text: safeText,
      font: CODE_FONT,
      size: Math.max(16, ctx.sizeHalfPt - 2),
      bold: ctx.bold,
      italics: ctx.italics,
      strike: ctx.strike,
      color: "0F172A",
      shading: {
        type: ShadingType.CLEAR,
        fill: "F1F5F9",
      },
    })
  }
  return new TextRun({
    text: safeText,
    font: ctx.font,
    size: ctx.sizeHalfPt,
    bold: ctx.bold,
    italics: ctx.italics,
    strike: ctx.strike,
    color: ctx.color,
  })
}

function parseDataUrlImage(href: string): { type: "png" | "jpg" | "gif" | "bmp"; data: Uint8Array<ArrayBuffer> } | null {
  const match = href.trim().match(/^data:image\/(png|jpe?g|gif|bmp);base64,([a-z0-9+/=\s]+)$/i)
  if (!match) return null
  const rawType = match[1].toLowerCase()
  const type = rawType === "jpeg" ? "jpg" : (rawType as "png" | "jpg" | "gif" | "bmp")
  try {
    const data = base64ToBytes(match[2].replace(/\s+/g, ""))
    if (data.byteLength === 0 || data.byteLength > 8 * 1024 * 1024) return null
    return { type, data }
  } catch {
    return null
  }
}

function inlineTokensToChildren(tokens: readonly Token[] | undefined, ctx: InlineStyleContext): ParagraphChild[] {
  if (!tokens || tokens.length === 0) return []
  const result: ParagraphChild[] = []

  for (const token of tokens) {
    switch (token.type) {
      case "text": {
        const textToken = token as Tokens.Text
        if (textToken.tokens && textToken.tokens.length > 0) {
          result.push(...inlineTokensToChildren(textToken.tokens, ctx))
        } else {
          const decoded = decodeHtmlEntities(textToken.text)
          const lines = decoded.split("\n")
          lines.forEach((line, idx) => {
            if (idx > 0) result.push(new TextRun({ break: 1 }))
            if (line) result.push(buildTextRun(line, ctx))
          })
        }
        break
      }
      case "escape": {
        const esc = token as Tokens.Escape
        result.push(buildTextRun(decodeHtmlEntities(esc.text), ctx))
        break
      }
      case "strong": {
        const strong = token as Tokens.Strong
        result.push(...inlineTokensToChildren(strong.tokens, { ...ctx, bold: true }))
        break
      }
      case "em": {
        const em = token as Tokens.Em
        result.push(...inlineTokensToChildren(em.tokens, { ...ctx, italics: true }))
        break
      }
      case "del": {
        const del = token as Tokens.Del
        result.push(...inlineTokensToChildren(del.tokens, { ...ctx, strike: true }))
        break
      }
      case "codespan": {
        const code = token as Tokens.Codespan
        result.push(buildTextRun(decodeHtmlEntities(code.text), { ...ctx, code: true }))
        break
      }
      case "br": {
        result.push(new TextRun({ break: 1 }))
        break
      }
      case "link": {
        const link = token as Tokens.Link
        const href = (link.href ?? "").trim()
        const innerRuns =
          link.tokens && link.tokens.length > 0
            ? inlineTokensToChildren(link.tokens, { ...ctx, color: "2563EB" })
            : [buildTextRun(decodeHtmlEntities(link.text || href), { ...ctx, color: "2563EB" })]

        if (isSafeHref(href) && /^https?:|^mailto:/i.test(href)) {
          ctx.stats.links += 1
          const styledRuns = innerRuns.map((child) => {
            if (child instanceof TextRun) return child
            return buildTextRun(decodeHtmlEntities(link.text || href), { ...ctx, color: "2563EB" })
          })
          result.push(
            new ExternalHyperlink({
              link: stripXmlIllegalChars(href),
              children: styledRuns.length > 0 ? styledRuns : [new TextRun({ text: stripXmlIllegalChars(href), style: "Hyperlink" })],
            }),
          )
        } else {
          result.push(...innerRuns)
        }
        break
      }
      case "image": {
        const img = token as Tokens.Image
        const embedded = parseDataUrlImage(img.href ?? "")
        if (embedded) {
          result.push(
            new ImageRun({
              type: embedded.type,
              data: embedded.data,
              transformation: { width: 320, height: 180 },
              altText: {
                title: stripXmlIllegalChars(img.title || img.text || "image"),
                description: stripXmlIllegalChars(img.text || "image"),
                name: stripXmlIllegalChars(img.text || "image"),
              },
            }),
          )
        } else {
          const label = decodeHtmlEntities(img.text || img.href || "image")
          result.push(buildTextRun(`[Image: ${label}]`, { ...ctx, italics: true, color: "64748B" }))
        }
        break
      }
      case "html": {
        const htmlToken = token as Tokens.HTML
        const plain = decodeHtmlEntities(htmlToken.text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
        if (plain.trim()) {
          result.push(buildTextRun(plain, ctx))
        }
        break
      }
      default: {
        if ("tokens" in token && Array.isArray(token.tokens)) {
          result.push(...inlineTokensToChildren(token.tokens, ctx))
        } else if ("text" in token && typeof token.text === "string" && token.text) {
          result.push(buildTextRun(decodeHtmlEntities(token.text), ctx))
        }
        break
      }
    }
  }

  return result
}

function toDocxAlignment(align: "left" | "center" | "right" | null): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === "center") return AlignmentType.CENTER
  if (align === "right") return AlignmentType.RIGHT
  return AlignmentType.LEFT
}

function buildCodeBlockParagraph(codeText: string, lang: string | undefined, baseSizeHalfPt: number): Paragraph[] {
  const blocks: Paragraph[] = []
  const cleanedLang = stripXmlIllegalChars((lang ?? "").trim())
  if (cleanedLang) {
    blocks.push(
      new Paragraph({
        spacing: { before: 120, after: 0 },
        shading: { type: ShadingType.CLEAR, fill: "E2E8F0" },
        border: {
          top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
          left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
          right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        },
        indent: { left: 160, right: 160 },
        children: [
          new TextRun({
            text: cleanedLang,
            font: CODE_FONT,
            size: Math.max(15, baseSizeHalfPt - 4),
            bold: true,
            color: "475569",
          }),
        ],
      }),
    )
  }

  const lines = stripXmlIllegalChars(codeText.replace(/\r\n?/g, "\n")).split("\n")
  const runs: TextRun[] = []
  lines.forEach((line, idx) => {
    if (idx > 0) runs.push(new TextRun({ break: 1 }))
    runs.push(
      new TextRun({
        text: line || " ",
        font: CODE_FONT,
        size: Math.max(16, baseSizeHalfPt - 3),
        color: "0F172A",
      }),
    )
  })

  blocks.push(
    new Paragraph({
      style: "CodeBlock",
      spacing: { before: cleanedLang ? 0 : 120, after: 160, line: 276 },
      shading: { type: ShadingType.CLEAR, fill: "F8FAFC" },
      border: {
        top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
        right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
      },
      indent: { left: 160, right: 160 },
      children: runs,
    }),
  )
  return blocks
}

function buildTableBlock(
  token: Tokens.Table,
  font: IFontAttributesProperties,
  baseSizeHalfPt: number,
  stats: MarkdownToDocxStats,
): Table {
  const cellBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: "CBD5E1",
  } as const
  const borders = {
    top: cellBorder,
    bottom: cellBorder,
    left: cellBorder,
    right: cellBorder,
  }
  const cellMargins = { top: 90, bottom: 90, left: 130, right: 130 }

  const colCount = Math.max(1, token.header.length)
  const colPct = Math.floor(100 / colCount)

  const headerRow = new TableRow({
    tableHeader: true,
    children: token.header.map((cell, colIdx) => {
      const align = token.align[colIdx] ?? cell.align ?? null
      const children = inlineTokensToChildren(cell.tokens, {
        font,
        sizeHalfPt: Math.max(18, baseSizeHalfPt - 1),
        color: "0F172A",
        stats,
      })
      return new TableCell({
        width: { size: colPct, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: "F1F5F9" },
        borders,
        margins: cellMargins,
        children: [
          new Paragraph({
            style: "TableHeader",
            alignment: toDocxAlignment(align),
            spacing: { before: 40, after: 40 },
            children: children.length > 0 ? children : [new TextRun({ text: "" })],
          }),
        ],
      })
    }),
  })

  const bodyRows = token.rows.map(
    (row, rowIdx) =>
      new TableRow({
        children: Array.from({ length: colCount }, (_, colIdx) => {
          const cell = row[colIdx]
          const align = token.align[colIdx] ?? cell?.align ?? null
          const children = cell
            ? inlineTokensToChildren(cell.tokens, {
                font,
                sizeHalfPt: Math.max(18, baseSizeHalfPt - 1),
                color: "1E293B",
                stats,
              })
            : []
          return new TableCell({
            width: { size: colPct, type: WidthType.PERCENTAGE },
            shading:
              rowIdx % 2 === 1
                ? { type: ShadingType.CLEAR, fill: "F8FAFC" }
                : undefined,
            borders,
            margins: cellMargins,
            children: [
              new Paragraph({
                alignment: toDocxAlignment(align),
                spacing: { before: 40, after: 40 },
                children: children.length > 0 ? children : [new TextRun({ text: "" })],
              }),
            ],
          })
        }),
      }),
  )

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...bodyRows],
  })
}

function buildListBlocks(
  listToken: Tokens.List,
  level: number,
  font: IFontAttributesProperties,
  baseSizeHalfPt: number,
  stats: MarkdownToDocxStats,
  orderedRefCounter: { count: number },
  orderedNumberingRefs: string[],
): Array<Paragraph | Table> {
  const clampedLevel = Math.min(5, Math.max(0, level))
  const out: Array<Paragraph | Table> = []

  let numberingRef = "md-bullet"
  if (listToken.ordered) {
    orderedRefCounter.count += 1
    numberingRef = `md-ordered-${orderedRefCounter.count}`
    orderedNumberingRefs.push(numberingRef)
  }

  for (const item of listToken.items) {
    stats.listItems += 1
    const inlineTokens: Token[] = []
    const nestedBlocks: Token[] = []

    for (const child of item.tokens) {
      if (child.type === "list" || child.type === "code" || child.type === "blockquote" || child.type === "table") {
        nestedBlocks.push(child)
      } else if (child.type === "paragraph") {
        const para = child as Tokens.Paragraph
        if (inlineTokens.length > 0) {
          inlineTokens.push({ type: "br", raw: "\n" })
        }
        inlineTokens.push(...para.tokens)
      } else if (child.type === "text") {
        const txt = child as Tokens.Text
        if (txt.tokens && txt.tokens.length > 0) {
          inlineTokens.push(...txt.tokens)
        } else {
          inlineTokens.push(txt)
        }
      } else if (child.type !== "checkbox" && child.type !== "space") {
        inlineTokens.push(child)
      }
    }

    const runs = inlineTokensToChildren(inlineTokens, {
      font,
      sizeHalfPt: baseSizeHalfPt,
      color: "1E293B",
      stats,
    })

    if (item.task) {
      const marker = item.checked ? "☑ " : "☐ "
      out.push(
        new Paragraph({
          spacing: { before: 40, after: 60, line: 300 },
          indent: { left: 360 + clampedLevel * 360, hanging: 240 },
          children: [
            new TextRun({
              text: marker,
              font,
              size: baseSizeHalfPt,
              color: item.checked ? "15803D" : "64748B",
            }),
            ...runs,
          ],
        }),
      )
    } else {
      out.push(
        new Paragraph({
          numbering: { reference: numberingRef, level: clampedLevel },
          spacing: { before: 40, after: 60, line: 300 },
          children: runs.length > 0 ? runs : [new TextRun({ text: "" })],
        }),
      )
    }

    for (const nested of nestedBlocks) {
      if (nested.type === "list") {
        out.push(
          ...buildListBlocks(
            nested as Tokens.List,
            level + 1,
            font,
            baseSizeHalfPt,
            stats,
            orderedRefCounter,
            orderedNumberingRefs,
          ),
        )
      } else {
        out.push(
          ...tokensToDocxBlocks(
            [nested],
            font,
            baseSizeHalfPt,
            stats,
            orderedRefCounter,
            orderedNumberingRefs,
            false,
          ),
        )
      }
    }
  }

  return out
}

function tokensToDocxBlocks(
  tokens: readonly Token[],
  font: IFontAttributesProperties,
  baseSizeHalfPt: number,
  stats: MarkdownToDocxStats,
  orderedRefCounter: { count: number },
  orderedNumberingRefs: string[],
  inBlockquote: boolean,
): Array<Paragraph | Table> {
  const blocks: Array<Paragraph | Table> = []

  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "def":
        break

      case "heading": {
        const heading = token as Tokens.Heading
        const depth = Math.min(6, Math.max(1, heading.depth))
        stats.headings += 1
        const sizeHalfPt = HEADING_SIZES_HALF_PT[depth - 1]
        blocks.push(
          new Paragraph({
            heading: HEADING_LEVELS[depth - 1],
            spacing: {
              before: depth === 1 ? 260 : depth === 2 ? 220 : 160,
              after: 100,
              line: 280,
            },
            children: inlineTokensToChildren(heading.tokens, {
              font,
              sizeHalfPt,
              color: depth <= 2 ? "0F172A" : "1E293B",
              stats,
            }),
          }),
        )
        break
      }

      case "paragraph": {
        const para = token as Tokens.Paragraph
        stats.paragraphs += 1
        const children = inlineTokensToChildren(para.tokens, {
          font,
          sizeHalfPt: baseSizeHalfPt,
          color: inBlockquote ? "475569" : "1E293B",
          stats,
        })
        if (inBlockquote) {
          blocks.push(
            new Paragraph({
              style: "Quote",
              spacing: { before: 80, after: 100, line: 300 },
              indent: { left: 420, right: 120 },
              border: {
                left: { style: BorderStyle.SINGLE, size: 18, space: 12, color: "64748B" },
              },
              shading: { type: ShadingType.CLEAR, fill: "F8FAFC" },
              children: children.length > 0 ? children : [new TextRun({ text: "" })],
            }),
          )
        } else {
          blocks.push(
            new Paragraph({
              spacing: { before: 60, after: 120, line: 320 },
              children: children.length > 0 ? children : [new TextRun({ text: "" })],
            }),
          )
        }
        break
      }

      case "blockquote": {
        const bq = token as Tokens.Blockquote
        blocks.push(
          ...tokensToDocxBlocks(
            bq.tokens,
            font,
            baseSizeHalfPt,
            stats,
            orderedRefCounter,
            orderedNumberingRefs,
            true,
          ),
        )
        break
      }

      case "code": {
        const code = token as Tokens.Code
        stats.codeBlocks += 1
        blocks.push(...buildCodeBlockParagraph(code.text, code.lang, baseSizeHalfPt))
        break
      }

      case "table": {
        const table = token as Tokens.Table
        stats.tables += 1
        blocks.push(buildTableBlock(table, font, baseSizeHalfPt, stats))
        // Add small spacer paragraph after table for clean Word readability
        blocks.push(new Paragraph({ spacing: { before: 0, after: 80 }, children: [] }))
        break
      }

      case "list": {
        const list = token as Tokens.List
        blocks.push(
          ...buildListBlocks(
            list,
            0,
            font,
            baseSizeHalfPt,
            stats,
            orderedRefCounter,
            orderedNumberingRefs,
          ),
        )
        break
      }

      case "hr": {
        blocks.push(
          new Paragraph({
            spacing: { before: 140, after: 140 },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: "CBD5E1" },
            },
            children: [],
          }),
        )
        break
      }

      case "html": {
        const html = token as Tokens.HTML
        const text = decodeHtmlEntities(html.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
        if (text) {
          stats.paragraphs += 1
          blocks.push(
            new Paragraph({
              spacing: { before: 60, after: 100, line: 300 },
              children: [buildTextRun(text, { font, sizeHalfPt: baseSizeHalfPt, color: "334155", stats })],
            }),
          )
        }
        break
      }

      default:
        break
    }
  }

  return blocks
}

function buildNumberingConfig(orderedRefs: readonly string[]) {
  const bullets = ["•", "◦", "▪", "•", "◦", "▪"] as const
  const bulletLevels = bullets.map((symbol, level) => ({
    level,
    format: LevelFormat.BULLET,
    text: symbol,
    alignment: AlignmentType.LEFT,
    style: {
      paragraph: {
        indent: { left: 420 + level * 360, hanging: 240 },
      },
    },
  }))

  const makeOrderedLevels = () =>
    Array.from({ length: 6 }, (_, level) => ({
      level,
      format: LevelFormat.DECIMAL,
      text: `%${level + 1}.`,
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: {
          indent: { left: 420 + level * 360, hanging: 240 },
        },
      },
    }))

  return {
    config: [
      {
        reference: "md-bullet",
        levels: bulletLevels,
      },
      ...orderedRefs.map((reference) => ({
        reference,
        levels: makeOrderedLevels(),
      })),
    ],
  }
}

export function renderMarkdownToSafePreviewHtml(markdown: string): string {
  if (!markdown.trim()) return ""
  const rendered = marked.parse(markdown, { async: false, gfm: true, breaks: false }) as string
  const withTaskGlyphs = rendered.replace(
    /<input\b[^>]*\btype=["']checkbox["'][^>]*>/gi,
    (tag) => (/\bchecked\b/i.test(tag) ? "☑ " : "☐ "),
  )
  return sanitizePreviewHtml(withTaskGlyphs)
}

export async function convertMarkdownToDocx(
  markdown: string,
  options: Partial<MarkdownToDocxOptions> = {},
): Promise<MarkdownToDocxResult> {
  if (!markdown.trim()) {
    throw new DocMarkdownError("emptyInput")
  }
  if (markdown.length > DOC_MARKDOWN_LIMITS.maxMarkdownChars) {
    throw new DocMarkdownError("markdownTooLarge", `${markdown.length}`)
  }

  const resolved: MarkdownToDocxOptions = {
    ...DEFAULT_MARKDOWN_TO_DOCX_OPTIONS,
    ...options,
  }

  const font = FONT_PRESETS[resolved.fontPreset] ?? FONT_PRESETS["cjk-sans"]
  const baseFontSizePt = Math.min(18, Math.max(9, Math.round(resolved.baseFontSizePt || 11)))
  const baseSizeHalfPt = baseFontSizePt * 2

  const stats: MarkdownToDocxStats = {
    headings: 0,
    paragraphs: 0,
    tables: 0,
    codeBlocks: 0,
    listItems: 0,
    links: 0,
    byteLength: 0,
  }

  const orderedRefCounter = { count: 0 }
  const orderedNumberingRefs: string[] = []

  const tokens = marked.lexer(markdown, { gfm: true, breaks: false })
  const blocks = tokensToDocxBlocks(
    tokens,
    font,
    baseSizeHalfPt,
    stats,
    orderedRefCounter,
    orderedNumberingRefs,
    false,
  )

  const docTitle = stripXmlIllegalChars(resolved.title.trim())
  const docAuthor = stripXmlIllegalChars(resolved.author.trim())

  const sectionChildren: Array<Paragraph | Table> =
    blocks.length > 0 ? blocks : [new Paragraph({ children: [] })]

  const doc = new Document({
    title: docTitle || undefined,
    creator: docAuthor || undefined,
    description: "Generated locally by Tool Station Doc ↔ Markdown Converter",
    numbering: buildNumberingConfig(orderedNumberingRefs),
    styles: {
      default: {
        document: {
          run: {
            font,
            size: baseSizeHalfPt,
            color: "1E293B",
          },
        },
        heading1: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[0], color: "0F172A" } },
        heading2: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[1], color: "0F172A" } },
        heading3: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[2], color: "1E293B" } },
        heading4: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[3], color: "1E293B" } },
        heading5: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[4], color: "1E293B" } },
        heading6: { run: { font, bold: true, size: HEADING_SIZES_HALF_PT[5], color: "1E293B" } },
      },
      paragraphStyles: [
        {
          id: "Quote",
          name: "Quote",
          basedOn: "Normal",
          next: "Normal",
          run: {
            font,
            italics: true,
            color: "475569",
          },
        },
        {
          id: "TableHeader",
          name: "TableHeader",
          basedOn: "Normal",
          next: "Normal",
          run: {
            font,
            bold: true,
            color: "0F172A",
          },
        },
        {
          id: "CodeBlock",
          name: "CodeBlock",
          basedOn: "Normal",
          next: "Normal",
          run: {
            font: CODE_FONT,
            size: Math.max(16, baseSizeHalfPt - 3),
            color: "0F172A",
          },
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        footers: resolved.includePageNumbers
          ? {
              default: new Footer({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES],
                        font,
                        size: 18,
                        color: "64748B",
                      }),
                    ],
                  }),
                ],
              }),
            }
          : undefined,
        children: sectionChildren,
      },
    ],
  })

  try {
    const arrayBuffer = await Packer.toArrayBuffer(doc)
    const bytes = toOwnedUint8Array(arrayBuffer)
    stats.byteLength = bytes.byteLength
    const inferredTitle =
      docTitle ||
      tokens.find((t): t is Tokens.Heading => t.type === "heading")?.text ||
      "document"
    const filename = `${sanitizeBaseFilename(inferredTitle, "document")}.docx`
    return { bytes, filename, stats }
  } catch (error) {
    throw new DocMarkdownError(
      "docxBuildFailed",
      error instanceof Error ? error.message : String(error),
    )
  }
}

// ---------------------------------------------------------------------------
// Built-in Sample Generators (Real .docx with embedded PNG, Dirty HTML, Markdown)
// ---------------------------------------------------------------------------

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i)
  chunk.set(data, 8)
  const crcInput = chunk.subarray(4, 8 + data.length)
  view.setUint32(8 + data.length, crc32(crcInput), false)
  return chunk
}

/** Generates a crisp valid RGB PNG banner purely in memory (zero network or canvas dependency). */
export function createSamplePngBytes(width = 160, height = 64): Uint8Array<ArrayBuffer> {
  const stride = 1 + width * 3
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * stride
    raw[rowOffset] = 0 // filter type None
    for (let x = 0; x < width; x++) {
      const px = rowOffset + 1 + x * 3
      const ratioX = x / Math.max(1, width - 1)
      const ratioY = y / Math.max(1, height - 1)
      const inStripe = Math.abs(x - y * 2) < 12 || (x > 20 && x < width - 20 && y > 18 && y < height - 18 && (y < 24 || y > height - 24))
      raw[px] = inStripe ? 248 : Math.round(30 + ratioX * 45)
      raw[px + 1] = inStripe ? 250 : Math.round(95 + ratioY * 65)
      raw[px + 2] = inStripe ? 252 : Math.round(135 + ratioX * 60)
    }
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressed = zlibSync(raw, { level: 6 })
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const cIhdr = makePngChunk("IHDR", ihdr)
  const cIdat = makePngChunk("IDAT", compressed)
  const cIend = makePngChunk("IEND", new Uint8Array(0))

  const total = sig.length + cIhdr.length + cIdat.length + cIend.length
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export async function buildSampleDocxBytes(): Promise<Uint8Array<ArrayBuffer>> {
  const samplePng = createSamplePngBytes(180, 72)
  const font = FONT_PRESETS["cjk-sans"]

  const doc = new Document({
    title: "Q3 产品架构评审纪要",
    creator: "Tool Station",
    numbering: buildNumberingConfig(["md-ordered-1"]),
    styles: {
      default: {
        heading1: { run: { font, bold: true, size: 34, color: "0F172A" } },
        heading2: { run: { font, bold: true, size: 28, color: "0F172A" } },
      },
      paragraphStyles: [
        {
          id: "Quote",
          name: "Quote",
          basedOn: "Normal",
          next: "Normal",
          run: { font, italics: true, color: "475569" },
        },
        {
          id: "TableHeader",
          name: "TableHeader",
          basedOn: "Normal",
          next: "Normal",
          run: { font, bold: true, color: "0F172A" },
        },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: "Q3 产品架构评审纪要 / Architecture Review", font, size: 34 })],
          }),
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({ text: "本示例文档由浏览器离线生成，包含 ", font }),
              new TextRun({ text: "粗体强调", font, bold: true }),
              new TextRun({ text: "、", font }),
              new TextRun({ text: "斜体备注", font, italics: true }),
              new TextRun({ text: "、", font }),
              new TextRun({ text: "已废弃方案", font, strike: true }),
              new TextRun({ text: " 以及标准超链接 ", font }),
              new ExternalHyperlink({
                link: "https://example.com/rfc-2026",
                children: [new TextRun({ text: "RFC-2026 设计文档", font, color: "2563EB" })],
              }),
              new TextRun({ text: "。", font }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: "1. 核心交付项", font, size: 28 })],
          }),
          new Paragraph({
            numbering: { reference: "md-bullet", level: 0 },
            children: [new TextRun({ text: "本地离线解析 .docx 并无损提取全部内嵌原图", font })],
          }),
          new Paragraph({
            numbering: { reference: "md-bullet", level: 0 },
            children: [new TextRun({ text: "一键导出 Markdown + images/ 目录 ZIP 包，直接拖入 Obsidian 或 GitHub", font })],
          }),
          new Paragraph({
            numbering: { reference: "md-ordered-1", level: 0 },
            children: [new TextRun({ text: "完成核心转换器单元测试与端到端闭环验证", font })],
          }),
          new Paragraph({
            numbering: { reference: "md-ordered-1", level: 0 },
            children: [new TextRun({ text: "确保所有富文本 HTML 经 DOMPurify 清洗后再渲染预览", font })],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: "2. 模块对比表", font, size: 28 })],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  new TableCell({ children: [new Paragraph({ style: "TableHeader", children: [new TextRun({ text: "模块", font })] })] }),
                  new TableCell({ children: [new Paragraph({ style: "TableHeader", children: [new TextRun({ text: "引擎", font })] })] }),
                  new TableCell({ children: [new Paragraph({ style: "TableHeader", children: [new TextRun({ text: "状态", font })] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "Word 解析", font })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "mammoth + Turndown", font })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "已就绪", font })] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "DOCX 生成", font })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "marked + docx", font })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: "已就绪", font })] })] }),
                ],
              }),
            ],
          }),
          new Paragraph({
            style: "Quote",
            spacing: { before: 140, after: 140 },
            children: [new TextRun({ text: "所有文档内容均在本地浏览器内存中完成处理，不经过任何远程服务器。", font })],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: "3. 内嵌架构示意插图", font, size: 28 })],
          }),
          new Paragraph({
            children: [
              new ImageRun({
                type: "png",
                data: samplePng,
                transformation: { width: 180, height: 72 },
                altText: {
                  title: "架构示意图",
                  description: "示例内嵌 PNG 架构图",
                  name: "sample-architecture.png",
                },
              }),
            ],
          }),
        ],
      },
    ],
  })

  const buffer = await Packer.toArrayBuffer(doc)
  return toOwnedUint8Array(buffer)
}

export const SAMPLE_DIRTY_RICH_HTML = `<div class="lark-doc-wrapper" data-lark-record-data="{&quot;id&quot;:42}" style="font-family:'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;line-height:1.8;">
  <style>.lark-doc-wrapper p { margin: 12px 0; color: red; }</style>
  <script>window.__xss = true; alert("blocked")</script>
  <h1 style="font-size:28px;color:#111;">飞书 / 公众号富文本清洗示例</h1>
  <p style="mso-line-height-rule:exactly;color:#333;">
    这段内容模拟从 <span style="font-weight:700;color:#d97706;">飞书文档</span>、<span style="font-style:italic;">Notion</span> 或微信公众号直接复制的剪贴板 HTML，
    包含 <span style="text-decoration:line-through;">冗余内联样式</span>、恶意脚本与 <a href="https://example.com/docs" onclick="alert(1)" style="color:#0969da;">参考链接</a>。
  </p>
  <blockquote style="border-left:4px solid #ccc;padding-left:12px;">
    <p>清洗器会先经 <strong>DOMPurify</strong> 剥离脚本与事件，再将语义样式规范化为标准 GFM Markdown。</p>
  </blockquote>
  <h2>任务清单</h2>
  <ul>
    <li><input type="checkbox" checked disabled /> 移除内联 <code>style</code>、<code>data-*</code> 与 <code>onclick</code></li>
    <li><input type="checkbox" disabled /> 保留 GFM 表格列对齐与代码块语言标注</li>
  </ul>
  <table border="1" cellpadding="6" style="border-collapse:collapse;width:100%;">
    <thead>
      <tr>
        <th style="text-align:left;background:#f5f5f5;">来源平台</th>
        <th style="text-align:center;background:#f5f5f5;">常见脏标签</th>
        <th style="text-align:right;background:#f5f5f5;">清洗结果</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="text-align:left;">飞书 / 语雀</td>
        <td style="text-align:center;"><span style="font-family:monospace;">data-lark-*</span> / 嵌套 span</td>
        <td style="text-align:right;">纯净 GFM</td>
      </tr>
      <tr>
        <td style="text-align:left;">微信公众号</td>
        <td style="text-align:center;"><section style="margin:0;">section + 内联样式</section></td>
        <td style="text-align:right;">可直接发布</td>
      </tr>
    </tbody>
  </table>
  <pre><code class="language-ts">export function hello(name: string): string {
  return \`Hello, \${name}!\`
}</code></pre>
  <p><img src="https://example.com/banner.png" alt="示例配图" onerror="alert('xss')" style="width:100%" /></p>
</div>`

export const SAMPLE_MARKDOWN_SPEC = `# 本地文档转换引擎技术方案

> **状态**：评审通过 · **版本**：v2.4 · 本文档可直接一键导出为排版规范的 Word (\`.docx\`) 文件。

## 1. 背景与设计目标

在日常技术写作与跨团队协作中，研发团队习惯使用 **Markdown** 维护规范与 *RFC*，而业务方与法务审阅则普遍依赖 Microsoft Word。本工具在浏览器本地完成双向无损转换，~~无需上传至第三方云端服务~~，兼顾隐私与排版质量。

更多背景参考 [Tool Station 架构说明](https://example.com/tool-station)。

## 2. 核心能力清单

- **块级语法全覆盖**：H1–H6 标题、引用块、分割线与等宽代码底纹
- **行内格式保真**：支持 **粗体**、*斜体*、~~删除线~~、\`inlineCode()\` 与外部超链接
- **多级列表与任务进度**：
  1. 解析 \`marked.lexer()\` 抽象语法树
  2. 映射为 Word OOXML 段落与编号层级
     - 保留中文雅黑 / 宋体与英文 Segoe UI / Calibri 混排字体

### 2.1 发布检查项

- [x] 支持 GFM 表格表头底色、边框与左/中/右列对齐
- [x] 支持自定义文档标题、作者元数据与页脚页码
- [ ] 支持用户粘贴飞书 / Notion 富文本一键清洗

## 3. 性能与安全限制

| 处理方向 | 输入上限 | 核心引擎 | 列对齐测试 |
| :--- | :---: | :---: | ---: |
| Word → Markdown | 32 MB / 200 图 | mammoth + Turndown | 100% 本地 |
| 富文本 → Markdown | 4 MB HTML | DOMPurify + Turndown | 零 XSS |
| Markdown → Word | 2 MB MD | marked + docx | 秒级导出 |

## 4. 示例代码

\`\`\`typescript
import { convertMarkdownToDocx } from "@/lib/doc-markdown-converter-tools"

const result = await convertMarkdownToDocx("# Hello Word", {
  title: "Architecture RFC",
  author: "Engineering",
  includePageNumbers: true,
})
console.log(result.filename, result.stats.byteLength)
\`\`\`

---

*文档末尾：启用「页脚页码」后，导出的 Word 文档将在底部居中自动显示当前页码与总页数。*`
