"use client"

import type { ComponentType } from "react"
import dynamic from "next/dynamic"
import {
  AppWindow,
  Archive,
  AudioWaveform,
  Barcode,
  Binary,
  BookOpen,
  Braces,
  Calculator,
  CalendarClock,
  Camera,
  CaseSensitive,
  CircleDot,
  Clapperboard,
  ClipboardList,
  Clock,
  Code,
  Container,
  Contrast,
  Crosshair,
  Database,
  DatabaseZap,
  Dices,
  FileCode2,
  FileImage,
  FileJson,
  FileKey2,
  FileLock2,
  FileText,
  Film,
  Fingerprint,
  FolderArchive,
  GitBranch,
  GitCompareArrows,
  GitFork,
  Globe2,
  Grid3X3,
  Hash,
  History,
  IdCard,
  Image,
  ImageDown,
  Images,
  Key,
  KeyRound,
  Layers,
  ListFilter,
  Link2,
  Lock,
  LockKeyhole,
  Network,
  Palette,
  PanelTop,
  PenLine,
  PenTool,
  QrCode,
  Radio,
  Regex,
  ScanQrCode,
  ScanSearch,
  ScanText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SpellCheck2,
  Stamp,
  Table2,
  TableProperties,
  Terminal,
  Thermometer,
  TrendingUp,
  Type,
  WandSparkles,
} from "lucide-react"

import type { LucideIcon } from "lucide-react"

/**
 * 工具 id → 图标与页面组件。
 *
 * 数据部分在 lib/tools/catalog.ts；这里只放 React 关注点。动态 import 的路径
 * 必须是字面量（打包器要静态分析），所以这张表只能手写，由
 * lib/tool-registry.test.ts 断言它与目录覆盖同一批 id。
 */
export interface ToolComponentEntry {
  icon: LucideIcon
  load: ComponentType
}

export const TOOL_COMPONENTS: Record<string, ToolComponentEntry> = {
  har: { icon: Network, load: dynamic(() => import("./har/page"), { ssr: false }) },
  "image-diff": { icon: GitCompareArrows, load: dynamic(() => import("./image-diff/page"), { ssr: false }) },
  "image-table": { icon: Table2, load: dynamic(() => import("./image-table/page"), { ssr: false }) },
  "image-redact": { icon: Shield, load: dynamic(() => import("./image-redact/page"), { ssr: false }) },
  "image-batch": { icon: Images, load: dynamic(() => import("./image-batch/page"), { ssr: false }) },
  ocr: { icon: ScanText, load: dynamic(() => import("./ocr/page"), { ssr: false }) },
  "image-to-svg": { icon: PenTool, load: dynamic(() => import("./image-to-svg/page"), { ssr: false }) },
  "pdf-to-image": { icon: FileImage, load: dynamic(() => import("./pdf-to-image/page"), { ssr: false }) },
  "pdf-watermark": { icon: Stamp, load: dynamic(() => import("./pdf-watermark/page"), { ssr: false }) },
  "pdf-security-compress": { icon: LockKeyhole, load: dynamic(() => import("./pdf-security-compress/page"), { ssr: false }) },
  pdf: { icon: FileText, load: dynamic(() => import("./pdf/page"), { ssr: false }) },
  sqlite: { icon: Database, load: dynamic(() => import("./sqlite/page"), { ssr: false }) },
  "binary-codec": { icon: Binary, load: dynamic(() => import("./binary-codec/page"), { ssr: false }) },
  url: { icon: Link2, load: dynamic(() => import("./url/page"), { ssr: false }) },
  "text-lines": { icon: ListFilter, load: dynamic(() => import("./text-lines/page"), { ssr: false }) },
  unicode: { icon: CaseSensitive, load: dynamic(() => import("./unicode/page"), { ssr: false }) },
  "audio-studio": {
    icon: AudioWaveform,
    load: dynamic(() => import("./audio-studio/page"), { ssr: false }),
  },
  "barcode-generator": {
    icon: Barcode,
    load: dynamic(() => import("./barcode-generator/page"), { ssr: false }),
  },
  "base-converter": {
    icon: Calculator,
    load: dynamic(() => import("./base-converter/page"), { ssr: false }),
  },
  bmi: {
    icon: ClipboardList,
    load: dynamic(() => import("./bmi/page"), { ssr: false }),
  },
  "case-converter": {
    icon: CaseSensitive,
    load: dynamic(() => import("./case-converter/page"), { ssr: false }),
  },
  certificate: {
    icon: ShieldCheck,
    load: dynamic(() => import("./certificate/page"), { ssr: false }),
  },
  "cjk-text-polisher": {
    icon: SpellCheck2,
    load: dynamic(() => import("./cjk-text-polisher/page"), { ssr: false }),
  },
  "classic-cipher": {
    icon: History,
    load: dynamic(() => import("./classic-cipher/page"), { ssr: false }),
  },
  color: {
    icon: CircleDot,
    load: dynamic(() => import("./color/page"), { ssr: false }),
  },
  compression: {
    icon: Archive,
    load: dynamic(() => import("./compression/page"), { ssr: false }),
  },
  crontab: {
    icon: CalendarClock,
    load: dynamic(() => import("./crontab/page"), { ssr: false }),
  },
  crypto: {
    icon: Lock,
    load: dynamic(() => import("./crypto/page"), { ssr: false }),
  },
  "css-visual-generator": {
    icon: Palette,
    load: dynamic(() => import("./css-visual-generator/page"), { ssr: false }),
  },
  csv: {
    icon: Table2,
    load: dynamic(() => import("./csv/page"), { ssr: false }),
  },
  currency: {
    icon: TrendingUp,
    load: dynamic(() => import("./currency/page"), { ssr: false }),
  },
  "curl-converter": {
    icon: Terminal,
    load: dynamic(() => import("./curl-converter/page"), { ssr: false }),
  },
  "data-detector": {
    icon: ScanSearch,
    load: dynamic(() => import("./data-detector/page"), { ssr: false }),
  },
  device: {
    icon: Smartphone,
    load: dynamic(() => import("./device/page"), { ssr: false }),
  },
  diff: {
    icon: GitCompareArrows,
    load: dynamic(() => import("./diff/page"), { ssr: false }),
  },
  "docker-converter": {
    icon: Container,
    load: dynamic(() => import("./docker-converter/page"), { ssr: false }),
  },
  encoding: {
    icon: Code,
    load: dynamic(() => import("./encoding/page"), { ssr: false }),
  },
  "exif-viewer": {
    icon: Camera,
    load: dynamic(() => import("./exif-viewer/page"), { ssr: false }),
  },
  "favicon-generator": {
    icon: AppWindow,
    load: dynamic(() => import("./favicon-generator/page"), { ssr: false }),
  },
  "gif-studio": {
    icon: Film,
    load: dynamic(() => import("./gif-studio/page"), { ssr: false }),
  },
  "gm-crypto": {
    icon: ShieldCheck,
    load: dynamic(() => import("./gm-crypto/page"), { ssr: false }),
  },
  hash: {
    icon: Hash,
    load: dynamic(() => import("./hash/page"), { ssr: false }),
  },
  "hex-binary": {
    icon: Binary,
    load: dynamic(() => import("./hex-binary/page"), { ssr: false }),
  },
  hmac: {
    icon: Key,
    load: dynamic(() => import("./hmac/page"), { ssr: false }),
  },
  "http-tester": {
    icon: PanelTop,
    load: dynamic(() => import("./http-tester/page"), { ssr: false }),
  },
  "id-toolkit": {
    icon: IdCard,
    load: dynamic(() => import("./id-toolkit/page"), { ssr: false }),
  },
  "image-compress": {
    icon: FileImage,
    load: dynamic(() => import("./image-compress/page"), { ssr: false }),
  },
  "image-convert": {
    icon: ImageDown,
    load: dynamic(() => import("./image-convert/page"), { ssr: false }),
  },
  "image-coordinates": {
    icon: Crosshair,
    load: dynamic(() => import("./image-coordinates/page"), { ssr: false }),
  },
  "image-editor": {
    icon: WandSparkles,
    load: dynamic(() => import("./image-editor/page"), { ssr: false }),
  },
  "image-to-base64": {
    icon: Image,
    load: dynamic(() => import("./image-to-base64/page"), { ssr: false }),
  },
  "image-watermark": {
    icon: ShieldAlert,
    load: dynamic(() => import("./image-watermark/page"), { ssr: false }),
  },
  jce: {
    icon: FileCode2,
    load: dynamic(() => import("./jce/page"), { ssr: false }),
  },
  json: {
    icon: FileJson,
    load: dynamic(() => import("./json/page"), { ssr: false }),
  },
  "json-graph": {
    icon: GitFork,
    load: dynamic(() => import("./json-graph/page"), { ssr: false }),
  },
  "json-schema": {
    icon: Braces,
    load: dynamic(() => import("./json-schema/page"), { ssr: false }),
  },
  "json-to-types": {
    icon: FileCode2,
    load: dynamic(() => import("./json-to-types/page"), { ssr: false }),
  },
  jwt: {
    icon: LockKeyhole,
    load: dynamic(() => import("./jwt/page"), { ssr: false }),
  },
  "jwt-cert-studio": {
    icon: FileKey2,
    load: dynamic(() => import("./jwt-cert-studio/page"), { ssr: false }),
  },
  markdown: {
    icon: FileText,
    load: dynamic(() => import("./markdown/page"), { ssr: false }),
  },
  "meme-splitter": {
    icon: Grid3X3,
    load: dynamic(() => import("./meme-splitter/page"), { ssr: false }),
  },
  "mermaid-latex-studio": {
    icon: GitBranch,
    load: dynamic(() => import("./mermaid-latex-studio/page"), { ssr: false }),
  },
  "office-viewer": {
    icon: FileText,
    load: dynamic(() => import("./office-viewer/page"), { ssr: false }),
  },
  "password-generator": {
    icon: KeyRound,
    load: dynamic(() => import("./password-generator/page"), { ssr: false }),
  },
  "password-hash": {
    icon: Fingerprint,
    load: dynamic(() => import("./password-hash/page"), { ssr: false }),
  },
  protobuf: {
    icon: Layers,
    load: dynamic(() => import("./protobuf/page"), { ssr: false }),
  },
  qrcode: {
    icon: QrCode,
    load: dynamic(() => import("./qrcode/page"), { ssr: false }),
  },
  "qrcode-decode": {
    icon: ScanQrCode,
    load: dynamic(() => import("./qrcode-decode/page"), { ssr: false }),
  },
  regex: {
    icon: Regex,
    load: dynamic(() => import("./regex/page"), { ssr: false }),
  },
  sql: {
    icon: Database,
    load: dynamic(() => import("./sql/page"), { ssr: false }),
  },
  "sql-data-sandbox": {
    icon: DatabaseZap,
    load: dynamic(() => import("./sql-data-sandbox/page"), { ssr: false }),
  },
  subnet: {
    icon: Network,
    load: dynamic(() => import("./subnet/page"), { ssr: false }),
  },
  "svg-optimizer": {
    icon: Sparkles,
    load: dynamic(() => import("./svg-optimizer/page"), { ssr: false }),
  },
  "screenshot-beautifier": {
    icon: WandSparkles,
    load: dynamic(() => import("./screenshot-beautifier/page"), { ssr: false }),
  },
  "table-converter": {
    icon: TableProperties,
    load: dynamic(() => import("./table-converter/page"), { ssr: false }),
  },
  "temperature-converter": {
    icon: Thermometer,
    load: dynamic(() => import("./temperature-converter/page"), { ssr: false }),
  },
  "text-stats": {
    icon: PenLine,
    load: dynamic(() => import("./text-stats/page"), { ssr: false }),
  },
  time: {
    icon: Clock,
    load: dynamic(() => import("./time/page"), { ssr: false }),
  },
  totp: {
    icon: LockKeyhole,
    load: dynamic(() => import("./totp/page"), { ssr: false }),
  },
  uuid: {
    icon: Dices,
    load: dynamic(() => import("./uuid/page"), { ssr: false }),
  },
  "video-studio": {
    icon: Clapperboard,
    load: dynamic(() => import("./video-studio/page"), { ssr: false }),
  },
  whois: {
    icon: Globe2,
    load: dynamic(() => import("./whois/page"), { ssr: false }),
  },
  "doc-markdown-converter": {
    icon: FileText,
    load: dynamic(() => import("./doc-markdown-converter/page"), { ssr: false }),
  },
  "color-palette-wcag": {
    icon: Contrast,
    load: dynamic(() => import("./color-palette-wcag/page"), { ssr: false }),
  },
  "config-dotenv-converter": {
    icon: FileCode2,
    load: dynamic(() => import("./config-dotenv-converter/page"), { ssr: false }),
  },
  "parquet-sql-workbench": {
    icon: TableProperties,
    load: dynamic(() => import("./parquet-sql-workbench/page"), { ssr: false }),
  },
  "archive-extractor": {
    icon: FolderArchive,
    load: dynamic(() => import("./archive-extractor/page"), { ssr: false }),
  },
  "font-subsetter": {
    icon: Type,
    load: dynamic(() => import("./font-subsetter/page"), { ssr: false }),
  },
  "realtime-stream-tester": {
    icon: Radio,
    load: dynamic(() => import("./realtime-stream-tester/page"), { ssr: false }),
  },
  "json-query": {
    icon: Terminal,
    load: dynamic(() => import("./json-query/page"), { ssr: false }),
  },
  "sql-ddl-workbench": {
    icon: Database,
    load: dynamic(() => import("./sql-ddl-workbench/page"), { ssr: false }),
  },
  "openapi-workbench": {
    icon: FileCode2,
    load: dynamic(() => import("./openapi-workbench/page"), { ssr: false }),
  },
  "ssh-age-crypto": {
    icon: FileLock2,
    load: dynamic(() => import("./ssh-age-crypto/page"), { ssr: false }),
  },
  "epub-toolkit": {
    icon: BookOpen,
    load: dynamic(() => import("./epub-toolkit/page"), { ssr: false }),
  },
  xml: {
    icon: FileCode2,
    load: dynamic(() => import("./xml/page"), { ssr: false }),
  },
}
