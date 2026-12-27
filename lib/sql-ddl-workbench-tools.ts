export type SqlDialect = "mysql" | "postgresql" | "sqlite"
export type ErLayoutDirection = "LR" | "TB"
export type OrmTarget = "prisma" | "drizzle" | "gorm" | "typescript-zod"
export type OrmNamingStyle = "camelCase" | "snake_case"
export type SqlDdlSampleId = "ecommerce-mysql" | "saas-rbac-pg" | "blog-sqlite"

export type CanonicalSqlType =
  | "bigint"
  | "int"
  | "smallint"
  | "decimal"
  | "float"
  | "boolean"
  | "string"
  | "text"
  | "uuid"
  | "date"
  | "datetime"
  | "time"
  | "json"
  | "bytes"
  | "enum"
  | "unknown"

export type SqlDdlErrorCode =
  | "emptyInput"
  | "inputTooLarge"
  | "invalidFileType"
  | "fileTooLarge"
  | "fileReadFailed"
  | "parseError"
  | "noTablesFound"
  | "tooManyTables"
  | "tooManyColumns"
  | "pngExportFailed"

export class SqlDdlWorkbenchError extends Error {
  readonly code: SqlDdlErrorCode
  readonly line?: number
  readonly column?: number
  readonly detail?: string

  constructor(
    code: SqlDdlErrorCode,
    options?: { message?: string; line?: number; column?: number; detail?: string },
  ) {
    super(options?.message ?? code)
    this.name = "SqlDdlWorkbenchError"
    this.code = code
    this.line = options?.line
    this.column = options?.column
    this.detail = options?.detail
  }
}

export const SQL_DDL_LIMITS = {
  maxInputBytes: 5 * 1024 * 1024,
  maxTables: 120,
  maxColumnsPerTable: 200,
  maxTotalColumns: 4000,
  maxForeignKeys: 400,
  maxIndexes: 600,
  wideTableColumnThreshold: 20,
  maxPngDimension: 8192,
  maxPngPixels: 32_000_000,
} as const

const ALLOWED_SQL_MIME_TYPES = new Set([
  "text/plain",
  "application/sql",
  "text/sql",
  "text/x-sql",
  "application/x-sql",
])

const ALLOWED_SQL_EXTENSIONS = new Set([".sql", ".ddl", ".txt"])

export function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength
  }
  return text.length * 2
}

export function normalizeMimeType(raw: string | undefined): string {
  if (!raw) return ""
  return raw.split(";")[0]?.trim().toLowerCase() ?? ""
}

export function getFileExtension(name: string | undefined): string {
  if (!name) return ""
  const trimmed = name.trim().toLowerCase()
  const dot = trimmed.lastIndexOf(".")
  if (dot < 0 || dot === trimmed.length - 1) return ""
  return trimmed.slice(dot)
}

export interface SqlFileValidationResult {
  ok: boolean
  code?: SqlDdlErrorCode
}

export function validateSqlDdlFile(file: {
  name?: string
  type?: string
  size: number
}): SqlFileValidationResult {
  if (file.size <= 0) {
    return { ok: false, code: "emptyInput" }
  }
  if (file.size > SQL_DDL_LIMITS.maxInputBytes) {
    return { ok: false, code: "fileTooLarge" }
  }

  const mime = normalizeMimeType(file.type)
  const ext = getFileExtension(file.name)

  // Strict MIME check: explicit non-generic MIME must be in the SQL/plain-text whitelist.
  if (mime !== "" && mime !== "application/octet-stream") {
    if (!ALLOWED_SQL_MIME_TYPES.has(mime)) {
      return { ok: false, code: "invalidFileType" }
    }
    return { ok: true }
  }

  // Only fall back to extension when MIME is empty or generic application/octet-stream.
  if (ALLOWED_SQL_EXTENSIONS.has(ext)) {
    return { ok: true }
  }
  return { ok: false, code: "invalidFileType" }
}

export type UnwrappedSqlIncoming =
  | { ok: true; kind: "text"; text: string }
  | { ok: true; kind: "file"; file: Blob; name?: string }
  | { ok: false; code: SqlDdlErrorCode }

export function unwrapIncomingSqlInput(value: unknown): UnwrappedSqlIncoming {
  if (typeof value === "string") {
    if (!value.trim()) {
      return { ok: false, code: "emptyInput" }
    }
    if (getUtf8ByteLength(value) > SQL_DDL_LIMITS.maxInputBytes) {
      return { ok: false, code: "inputTooLarge" }
    }
    return { ok: true, kind: "text", text: value }
  }

  if (typeof Blob !== "undefined" && value instanceof Blob) {
    if (typeof File !== "undefined" && value instanceof File) {
      const check = validateSqlDdlFile(value)
      if (!check.ok) {
        return { ok: false, code: check.code ?? "invalidFileType" }
      }
      return { ok: true, kind: "file", file: value, name: value.name }
    }

    if (value.size <= 0) {
      return { ok: false, code: "emptyInput" }
    }
    if (value.size > SQL_DDL_LIMITS.maxInputBytes) {
      return { ok: false, code: "fileTooLarge" }
    }
    const mime = normalizeMimeType(value.type)
    if (!ALLOWED_SQL_MIME_TYPES.has(mime)) {
      return { ok: false, code: "invalidFileType" }
    }
    return { ok: true, kind: "file", file: value }
  }

  return { ok: false, code: "invalidFileType" }
}

export interface SqlColumn {
  name: string
  rawType: string
  canonicalType: CanonicalSqlType
  length?: number
  scale?: number
  unsigned: boolean
  isArray: boolean
  nullable: boolean
  explicitNullable: boolean
  isPrimaryKey: boolean
  isUnique: boolean
  isAutoIncrement: boolean
  isForeignKey: boolean
  defaultValue: string | null
  comment: string | null
  enumValues?: string[]
}

export interface SqlIndex {
  name: string
  tableName: string
  columns: string[]
  unique: boolean
  source: "inline" | "table" | "create-index"
}

export interface SqlForeignKey {
  id: string
  name: string
  sourceTable: string
  sourceColumns: string[]
  targetTable: string
  targetColumns: string[]
  onDelete: string | null
  onUpdate: string | null
  cardinality: "1:1" | "N:1"
}

export interface SqlTable {
  name: string
  schema: string | null
  comment: string | null
  columns: SqlColumn[]
  primaryKeyColumns: string[]
  indexes: SqlIndex[]
}

export interface SqlSchemaModel {
  dialect: SqlDialect
  tables: SqlTable[]
  foreignKeys: SqlForeignKey[]
  warnings: string[]
  stats: {
    tableCount: number
    columnCount: number
    foreignKeyCount: number
    indexCount: number
    primaryKeyCount: number
  }
}

export interface PreprocessedStatement {
  sql: string
  startLine: number
  kind: "ddl" | "ignored" | "enum"
}

export interface PreprocessSqlResult {
  statements: PreprocessedStatement[]
  enumTypes: Map<string, string[]>
  notices: string[]
}

const IGNORED_LEADING_STATEMENT_RE =
  /^(?:USE|SET|PRAGMA|BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|DROP\s+(?:TABLE|INDEX|VIEW|DATABASE|SCHEMA|TYPE)|CREATE\s+(?:DATABASE|SCHEMA|EXTENSION|SEQUENCE|VIEW|TRIGGER)|LOCK\s+TABLES|UNLOCK\s+TABLES|GRANT|REVOKE|INSERT|UPDATE|DELETE|SELECT)\b/i

const PG_ENUM_RE =
  /^CREATE\s+TYPE\s+(?:(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][\w$]*))\.)?(?:"([^"]+)"|`([^`]+)`|([A-Za-z_][\w$]*))\s+AS\s+ENUM\s*\(([\s\S]+)\)\s*$/i

function stripLeadingSqlComments(statement: string): { cleaned: string; addedLines: number } {
  let i = 0
  let lines = 0
  const len = statement.length

  while (i < len) {
    const ch = statement[i]
    if (ch === " " || ch === "\t" || ch === "\r") {
      i += 1
      continue
    }
    if (ch === "\n") {
      lines += 1
      i += 1
      continue
    }
    if (ch === "-" && statement[i + 1] === "-") {
      i += 2
      while (i < len && statement[i] !== "\n") i += 1
      continue
    }
    if (ch === "#") {
      i += 1
      while (i < len && statement[i] !== "\n") i += 1
      continue
    }
    if (ch === "/" && statement[i + 1] === "*") {
      i += 2
      while (i < len && !(statement[i] === "*" && statement[i + 1] === "/")) {
        if (statement[i] === "\n") lines += 1
        i += 1
      }
      i = Math.min(len, i + 2)
      continue
    }
    break
  }

  return { cleaned: statement.slice(i).trim(), addedLines: lines }
}

function splitSqlStatements(sql: string): Array<{ text: string; startLine: number }> {
  const result: Array<{ text: string; startLine: number }> = []
  let current = ""
  let stmtStartLine = 1
  let currentLine = 1
  let inSingle = false
  let inDouble = false
  let inBacktick = false
  let inLineComment = false
  let inBlockComment = false
  let dollarTag: string | null = null

  const pushCurrent = () => {
    const { cleaned, addedLines } = stripLeadingSqlComments(current)
    if (cleaned.length > 0) {
      result.push({ text: cleaned, startLine: stmtStartLine + addedLines })
    }
    current = ""
    stmtStartLine = currentLine
  }

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (inLineComment) {
      current += ch
      if (ch === "\n") {
        currentLine += 1
        inLineComment = false
      }
      continue
    }

    if (inBlockComment) {
      current += ch
      if (ch === "\n") currentLine += 1
      if (ch === "*" && next === "/") {
        current += "/"
        i += 1
        inBlockComment = false
      }
      continue
    }

    if (dollarTag !== null) {
      if (ch === "\n") currentLine += 1
      if (ch === "$" && sql.startsWith(dollarTag, i)) {
        current += dollarTag
        i += dollarTag.length - 1
        dollarTag = null
      } else {
        current += ch
      }
      continue
    }

    if (inSingle) {
      current += ch
      if (ch === "\n") currentLine += 1
      if (ch === "\\" && next !== undefined) {
        current += next
        if (next === "\n") currentLine += 1
        i += 1
        continue
      }
      if (ch === "'") {
        if (next === "'") {
          current += "'"
          i += 1
        } else {
          inSingle = false
        }
      }
      continue
    }

    if (inDouble) {
      current += ch
      if (ch === "\n") currentLine += 1
      if (ch === '"') {
        if (next === '"') {
          current += '"'
          i += 1
        } else {
          inDouble = false
        }
      }
      continue
    }

    if (inBacktick) {
      current += ch
      if (ch === "\n") currentLine += 1
      if (ch === "`") {
        if (next === "`") {
          current += "`"
          i += 1
        } else {
          inBacktick = false
        }
      }
      continue
    }

    if (ch === "-" && next === "-") {
      inLineComment = true
      current += "--"
      i += 1
      continue
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true
      current += "/*"
      i += 1
      continue
    }

    if (ch === "'") {
      inSingle = true
      current += ch
      continue
    }

    if (ch === '"') {
      inDouble = true
      current += ch
      continue
    }

    if (ch === "`") {
      inBacktick = true
      current += ch
      continue
    }

    if (ch === "$") {
      const rest = sql.slice(i)
      const tagMatch = /^\$[A-Za-z0-9_]*\$/.exec(rest)
      if (tagMatch) {
        dollarTag = tagMatch[0]
        current += dollarTag
        i += dollarTag.length - 1
        continue
      }
    }

    if (ch === ";") {
      pushCurrent()
      continue
    }

    if (ch === "\n") {
      currentLine += 1
    }
    if (current.length === 0 && (ch === " " || ch === "\t" || ch === "\r" || ch === "\n")) {
      stmtStartLine = currentLine
      continue
    }
    current += ch
  }

  pushCurrent()
  return result
}

function replaceOutsideStrings(
  sql: string,
  replacer: (segment: string) => string,
): string {
  const parts: string[] = []
  let buf = ""
  let i = 0
  const len = sql.length

  const flush = () => {
    if (buf.length > 0) {
      parts.push(replacer(buf))
      buf = ""
    }
  }

  while (i < len) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (ch === "'" || ch === '"' || ch === "`") {
      flush()
      const quote = ch
      let quoted = ch
      i += 1
      while (i < len) {
        const cur = sql[i]
        quoted += cur
        if (quote === "'" && cur === "\\" && i + 1 < len) {
          i += 1
          quoted += sql[i]
        } else if (cur === quote) {
          if (sql[i + 1] === quote) {
            i += 1
            quoted += quote
          } else {
            i += 1
            break
          }
        }
        i += 1
      }
      parts.push(quoted)
      continue
    }

    if (ch === "-" && next === "-") {
      flush()
      let comment = ""
      while (i < len && sql[i] !== "\n") {
        comment += sql[i]
        i += 1
      }
      parts.push(comment)
      continue
    }

    if (ch === "/" && next === "*") {
      flush()
      let comment = "/*"
      i += 2
      while (i < len && !(sql[i] === "*" && sql[i + 1] === "/")) {
        comment += sql[i]
        i += 1
      }
      if (i < len) {
        comment += "*/"
        i += 2
      }
      parts.push(comment)
      continue
    }

    buf += ch
    i += 1
  }

  flush()
  return parts.join("")
}

function normalizeStatementForDialect(
  rawSql: string,
  dialect: SqlDialect,
  enumTypes: ReadonlyMap<string, string[]>,
): string {
  return replaceOutsideStrings(rawSql, (segment) => {
    let out = segment

    // Normalize PostgreSQL GENERATED ALWAYS AS IDENTITY (node-sql-parser PG grammar expects BY DEFAULT)
    out = out.replace(
      /\bGENERATED\s+ALWAYS\s+AS\s+IDENTITY\b/gi,
      "GENERATED BY DEFAULT AS IDENTITY",
    )

    // Strip SQLite / PG computed column expressions that parser grammars may reject
    out = out.replace(
      /\bGENERATED\s+ALWAYS\s+AS\s*\([^)]*\)\s*(?:STORED|VIRTUAL)\b/gi,
      "",
    )

    if (dialect === "mysql") {
      // Gentle compatibility if a user pastes PG/SQLite types into MySQL mode
      out = out.replace(/\bTIMESTAMPTZ\b/gi, "TIMESTAMP")
      out = out.replace(/\bTIMESTAMP\s+WITH(?:OUT)?\s+TIME\s+ZONE\b/gi, "TIMESTAMP")
      out = out.replace(/\bJSONB\b/gi, "JSON")
      out = out.replace(/\bBIGSERIAL\b/gi, "BIGINT AUTO_INCREMENT")
      out = out.replace(/\bSMALLSERIAL\b/gi, "SMALLINT AUTO_INCREMENT")
      out = out.replace(/\bSERIAL\b/gi, "INT AUTO_INCREMENT")
      out = out.replace(/\bUUID\b/gi, "CHAR(36)")
      out = out.replace(/\bBYTEA\b/gi, "BLOB")
      out = out.replace(/\bAUTOINCREMENT\b/gi, "AUTO_INCREMENT")
    } else if (dialect === "postgresql") {
      out = out.replace(/\bAUTO_INCREMENT\b/gi, "")
      out = out.replace(/\bAUTOINCREMENT\b/gi, "")
      out = out.replace(/\bCITEXT\b/gi, "TEXT")
      out = out.replace(/\bINET\b/gi, "VARCHAR(45)")
      out = out.replace(/\bCIDR\b/gi, "VARCHAR(45)")
      out = out.replace(/\bMACADDR\b/gi, "VARCHAR(32)")
      // Replace registered custom enum type names with TEXT so node-sql-parser PG accepts them
      for (const enumName of enumTypes.keys()) {
        const escaped = enumName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        out = out.replace(new RegExp(`\\b${escaped}\\b`, "gi"), "TEXT")
      }
    } else if (dialect === "sqlite") {
      out = out.replace(/\bTIMESTAMPTZ\b/gi, "DATETIME")
      out = out.replace(/\bTIMESTAMP\s+WITH(?:OUT)?\s+TIME\s+ZONE\b/gi, "DATETIME")
      out = out.replace(/\bJSONB\b/gi, "TEXT")
      out = out.replace(/\bUUID\b/gi, "TEXT")
      out = out.replace(/\bBIGSERIAL\b/gi, "INTEGER")
      out = out.replace(/\bSERIAL\b/gi, "INTEGER")
      out = out.replace(/\bAUTO_INCREMENT\b/gi, "AUTOINCREMENT")
      out = out.replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP\b/gi, "")
    }

    return out
  })
}

export function preprocessSqlDdl(sql: string, dialect: SqlDialect): PreprocessSqlResult {
  const cleanedSql = sql.replace(/^\uFEFF/, "")
  const rawStatements = splitSqlStatements(cleanedSql)
  const enumTypes = new Map<string, string[]>()
  const notices: string[] = []
  const statements: PreprocessedStatement[] = []

  for (const item of rawStatements) {
    const enumMatch = PG_ENUM_RE.exec(item.text)
    if (enumMatch) {
      const enumName = (enumMatch[4] ?? enumMatch[5] ?? enumMatch[6] ?? "").toLowerCase()
      const valuesBlock = enumMatch[7] ?? ""
      const values: string[] = []
      const valueRe = /'((?:''|[^'])*)'/g
      let m: RegExpExecArray | null = valueRe.exec(valuesBlock)
      while (m !== null) {
        values.push(m[1].replace(/''/g, "'"))
        m = valueRe.exec(valuesBlock)
      }
      if (enumName && values.length > 0) {
        enumTypes.set(enumName, values)
      }
      statements.push({ sql: item.text, startLine: item.startLine, kind: "enum" })
      continue
    }

    if (IGNORED_LEADING_STATEMENT_RE.test(item.text)) {
      const head = item.text.split(/\s+/).slice(0, 2).join(" ").toUpperCase()
      notices.push(`Skipped non-schema statement: ${head}`)
      statements.push({ sql: item.text, startLine: item.startLine, kind: "ignored" })
      continue
    }

    const normalized = normalizeStatementForDialect(item.text, dialect, enumTypes)
    statements.push({ sql: normalized, startLine: item.startLine, kind: "ddl" })
  }

  return { statements, enumTypes, notices }
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function extractIdentifier(node: unknown): string | null {
  if (typeof node === "string") {
    return node.replace(/^[`"[]|[`"\]]$/g, "")
  }
  if (!isRecord(node)) return null
  if (typeof node.table === "string" && !("column" in node)) {
    return extractIdentifier(node.table)
  }
  if (typeof node.name === "string") {
    return extractIdentifier(node.name)
  }
  if ("column" in node && node.column !== undefined && node.column !== null) {
    return extractIdentifier(node.column)
  }
  if ("expr" in node && node.expr !== undefined && node.expr !== null) {
    return extractIdentifier(node.expr)
  }
  if (typeof node.value === "string") {
    return extractIdentifier(node.value)
  }
  return null
}

function extractTableRef(node: unknown): { schema: string | null; table: string } | null {
  const target = Array.isArray(node) ? node[0] : node
  if (!isRecord(target)) return null
  const table = extractIdentifier(target.table)
  if (!table) return null
  const db = extractIdentifier(target.db ?? target.schema)
  return { schema: db, table }
}

function extractColumnList(nodes: unknown): string[] {
  if (!Array.isArray(nodes)) return []
  const cols: string[] = []
  for (const item of nodes) {
    const id = extractIdentifier(item)
    if (id) cols.push(id)
  }
  return cols
}

function extractDefaultExpr(node: unknown): string | null {
  if (node === null || node === undefined) return null
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    return String(node)
  }
  if (!isRecord(node)) return null

  if (node.type === "default" && "value" in node) {
    return extractDefaultExpr(node.value)
  }
  if (node.type === "single_quote_string" || node.type === "double_quote_string") {
    return `'${String(node.value ?? "")}'`
  }
  if (node.type === "number") {
    return String(node.value ?? "")
  }
  if (node.type === "bool") {
    return String(node.value ?? "")
  }
  if (node.type === "null") {
    return "NULL"
  }
  if (node.type === "origin" && typeof node.value === "string") {
    return node.value
  }
  if (node.type === "unary_expr" && typeof node.operator === "string") {
    const inner = extractDefaultExpr(node.expr)
    return inner !== null ? `${node.operator}${inner}` : null
  }
  if (node.type === "cast") {
    const expr = extractDefaultExpr(node.expr)
    return expr
  }
  if (node.type === "function") {
    const nameObj = node.name
    let fnName = ""
    if (typeof nameObj === "string") {
      fnName = nameObj
    } else if (isRecord(nameObj) && Array.isArray(nameObj.name)) {
      fnName = nameObj.name.map((part) => extractIdentifier(part) ?? "").filter(Boolean).join(".")
    }
    if (!fnName) return null
    const argsNode = node.args
    const argList =
      isRecord(argsNode) && Array.isArray(argsNode.value)
        ? argsNode.value.map((arg) => extractDefaultExpr(arg) ?? "").filter(Boolean)
        : []
    if (/^CURRENT_(?:TIMESTAMP|DATE|TIME)$/i.test(fnName) && argList.length === 0) {
      return fnName.toUpperCase()
    }
    return `${fnName}(${argList.join(", ")})`
  }
  if (typeof node.value === "string" || typeof node.value === "number") {
    return String(node.value)
  }
  return null
}

function extractStringLiteral(node: unknown): string | null {
  if (typeof node === "string") {
    return node.replace(/^['"]|['"]$/g, "")
  }
  if (!isRecord(node)) return null
  if (typeof node.value === "string") {
    return node.value.replace(/^['"]|['"]$/g, "")
  }
  if ("value" in node) return extractStringLiteral(node.value)
  if ("expr" in node) return extractStringLiteral(node.expr)
  return null
}

export function mapRawTypeToCanonical(
  dataType: string,
  enumValues?: string[],
): { canonicalType: CanonicalSqlType; isArray: boolean; isSerial: boolean } {
  const cleaned = dataType.trim().toUpperCase()
  const isArray = cleaned.endsWith("[]")
  const base = isArray ? cleaned.slice(0, -2).trim() : cleaned

  if (enumValues && enumValues.length > 0) {
    return { canonicalType: "enum", isArray, isSerial: false }
  }
  if (base === "ENUM") {
    return { canonicalType: "enum", isArray, isSerial: false }
  }
  if (base === "BIGSERIAL") {
    return { canonicalType: "bigint", isArray, isSerial: true }
  }
  if (base === "SERIAL") {
    return { canonicalType: "int", isArray, isSerial: true }
  }
  if (base === "SMALLSERIAL") {
    return { canonicalType: "smallint", isArray, isSerial: true }
  }
  if (base === "BIGINT" || base === "INT8") {
    return { canonicalType: "bigint", isArray, isSerial: false }
  }
  if (base === "SMALLINT" || base === "INT2" || base === "TINYINT") {
    return { canonicalType: "smallint", isArray, isSerial: false }
  }
  if (base === "INT" || base === "INTEGER" || base === "INT4" || base === "MEDIUMINT") {
    return { canonicalType: "int", isArray, isSerial: false }
  }
  if (base === "DECIMAL" || base === "NUMERIC" || base === "MONEY") {
    return { canonicalType: "decimal", isArray, isSerial: false }
  }
  if (
    base === "FLOAT" ||
    base === "DOUBLE" ||
    base === "DOUBLE PRECISION" ||
    base === "REAL" ||
    base === "FLOAT4" ||
    base === "FLOAT8"
  ) {
    return { canonicalType: "float", isArray, isSerial: false }
  }
  if (base === "BOOL" || base === "BOOLEAN" || base === "BIT") {
    return { canonicalType: "boolean", isArray, isSerial: false }
  }
  if (base === "UUID") {
    return { canonicalType: "uuid", isArray, isSerial: false }
  }
  if (base === "DATE") {
    return { canonicalType: "date", isArray, isSerial: false }
  }
  if (base === "TIME" || base === "TIMETZ") {
    return { canonicalType: "time", isArray, isSerial: false }
  }
  if (base === "TIMESTAMP" || base === "TIMESTAMPTZ" || base === "DATETIME") {
    return { canonicalType: "datetime", isArray, isSerial: false }
  }
  if (base === "JSON" || base === "JSONB") {
    return { canonicalType: "json", isArray, isSerial: false }
  }
  if (
    base === "BLOB" ||
    base === "LONGBLOB" ||
    base === "MEDIUMBLOB" ||
    base === "TINYBLOB" ||
    base === "BYTEA" ||
    base === "BINARY" ||
    base === "VARBINARY"
  ) {
    return { canonicalType: "bytes", isArray, isSerial: false }
  }
  if (
    base === "TEXT" ||
    base === "LONGTEXT" ||
    base === "MEDIUMTEXT" ||
    base === "TINYTEXT" ||
    base === "CLOB"
  ) {
    return { canonicalType: "text", isArray, isSerial: false }
  }
  if (
    base === "VARCHAR" ||
    base === "CHAR" ||
    base === "CHARACTER" ||
    base === "CHARACTER VARYING" ||
    base === "NVARCHAR" ||
    base === "NCHAR" ||
    base === "STRING"
  ) {
    return { canonicalType: "string", isArray, isSerial: false }
  }
  return { canonicalType: "unknown", isArray, isSerial: false }
}

function formatRawType(def: UnknownRecord): {
  rawType: string
  dataType: string
  length?: number
  scale?: number
  unsigned: boolean
  enumValues?: string[]
} {
  const dataType = typeof def.dataType === "string" ? def.dataType.toUpperCase() : "TEXT"
  const length = typeof def.length === "number" ? def.length : undefined
  const scale = typeof def.scale === "number" ? def.scale : undefined
  const suffixes = Array.isArray(def.suffix)
    ? def.suffix.map((item) => String(item).toUpperCase())
    : []
  const unsigned = suffixes.includes("UNSIGNED")

  let enumValues: string[] | undefined
  if (dataType === "ENUM" && isRecord(def.expr) && Array.isArray(def.expr.value)) {
    enumValues = def.expr.value
      .map((item) => extractStringLiteral(item))
      .filter((item): item is string => item !== null)
  }

  let rawType = dataType
  if (enumValues && enumValues.length > 0) {
    rawType = `ENUM(${enumValues.map((v) => `'${v}'`).join(", ")})`
  } else if (length !== undefined && scale !== undefined) {
    rawType = `${dataType}(${length},${scale})`
  } else if (length !== undefined) {
    rawType = `${dataType}(${length})`
  }

  if (suffixes.length > 0) {
    rawType = `${rawType} ${suffixes.join(" ")}`
  }

  return { rawType, dataType, length, scale, unsigned, enumValues }
}

function parseReferenceActions(refDef: UnknownRecord): {
  onDelete: string | null
  onUpdate: string | null
} {
  let onDelete: string | null = null
  let onUpdate: string | null = null
  if (!Array.isArray(refDef.on_action)) return { onDelete, onUpdate }

  for (const act of refDef.on_action) {
    if (!isRecord(act)) continue
    const actionType = String(act.type ?? "").toLowerCase()
    const rawVal = isRecord(act.value) ? String(act.value.value ?? "") : String(act.value ?? "")
    const normalizedVal = rawVal.trim().toUpperCase()
    if (!normalizedVal) continue
    if (actionType.includes("delete")) onDelete = normalizedVal
    else if (actionType.includes("update")) onUpdate = normalizedVal
  }
  return { onDelete, onUpdate }
}

export function normalizeAstStatementsToSchema(
  astStatements: readonly unknown[],
  dialect: SqlDialect,
  notices: readonly string[] = [],
): SqlSchemaModel {
  const tablesByLower = new Map<string, SqlTable>()
  const tableOrder: SqlTable[] = []
  const foreignKeys: SqlForeignKey[] = []
  const warnings: string[] = [...notices]
  let totalColumns = 0
  let totalIndexes = 0

  const addIndexToTable = (table: SqlTable, index: SqlIndex) => {
    if (index.columns.length === 0) return
    totalIndexes += 1
    if (totalIndexes > SQL_DDL_LIMITS.maxIndexes) {
      warnings.push(`Index limit (${SQL_DDL_LIMITS.maxIndexes}) exceeded; remaining indexes skipped.`)
      return
    }
    const exists = table.indexes.some(
      (item) =>
        item.name.toLowerCase() === index.name.toLowerCase() &&
        item.columns.join(",").toLowerCase() === index.columns.join(",").toLowerCase() &&
        item.unique === index.unique,
    )
    if (!exists) {
      table.indexes.push(index)
    }
  }

  const addForeignKey = (
    sourceTable: string,
    sourceColumns: string[],
    targetTable: string,
    targetColumns: string[],
    constraintName: string | null,
    onDelete: string | null,
    onUpdate: string | null,
  ) => {
    if (sourceColumns.length === 0 || targetColumns.length === 0) return
    if (foreignKeys.length >= SQL_DDL_LIMITS.maxForeignKeys) {
      warnings.push(
        `Foreign key limit (${SQL_DDL_LIMITS.maxForeignKeys}) exceeded; remaining constraints skipped.`,
      )
      return
    }
    const dedupeKey = `${sourceTable.toLowerCase()}(${sourceColumns.join(",").toLowerCase()})->${targetTable.toLowerCase()}(${targetColumns.join(",").toLowerCase()})`
    const duplicate = foreignKeys.some(
      (fk) =>
        `${fk.sourceTable.toLowerCase()}(${fk.sourceColumns.join(",").toLowerCase()})->${fk.targetTable.toLowerCase()}(${fk.targetColumns.join(",").toLowerCase()})` ===
        dedupeKey,
    )
    if (duplicate) return

    const name =
      constraintName?.trim() ||
      `fk_${sourceTable}_${sourceColumns.join("_")}_${targetTable}`
    foreignKeys.push({
      id: `fk-${foreignKeys.length + 1}-${sourceTable}-${sourceColumns.join("_")}`,
      name,
      sourceTable,
      sourceColumns,
      targetTable,
      targetColumns,
      onDelete,
      onUpdate,
      cardinality: "N:1",
    })
  }

  for (const stmt of astStatements) {
    if (!isRecord(stmt)) continue
    const stmtType = String(stmt.type ?? "").toLowerCase()
    const keyword = String(stmt.keyword ?? "").toLowerCase()

    // 1. CREATE TABLE
    if (stmtType === "create" && keyword === "table") {
      const tableRef = extractTableRef(stmt.table)
      if (!tableRef) continue

      const lowerName = tableRef.table.toLowerCase()
      if (tablesByLower.has(lowerName)) {
        warnings.push(`Duplicate CREATE TABLE for "${tableRef.table}" ignored.`)
        continue
      }
      if (tableOrder.length >= SQL_DDL_LIMITS.maxTables) {
        throw new SqlDdlWorkbenchError("tooManyTables", {
          detail: `${SQL_DDL_LIMITS.maxTables}`,
        })
      }

      let tableComment: string | null = null
      if (Array.isArray(stmt.table_options)) {
        for (const opt of stmt.table_options) {
          if (isRecord(opt) && String(opt.keyword ?? "").toLowerCase() === "comment") {
            tableComment = extractStringLiteral(opt.value)
          }
        }
      }

      const table: SqlTable = {
        name: tableRef.table,
        schema: tableRef.schema,
        comment: tableComment,
        columns: [],
        primaryKeyColumns: [],
        indexes: [],
      }

      const defs = Array.isArray(stmt.create_definitions) ? stmt.create_definitions : []
      for (const def of defs) {
        if (!isRecord(def)) continue
        const resource = String(def.resource ?? "").toLowerCase()

        if (resource === "column") {
          const colName = extractIdentifier(def.column)
          if (!colName) continue

          if (table.columns.length >= SQL_DDL_LIMITS.maxColumnsPerTable) {
            throw new SqlDdlWorkbenchError("tooManyColumns", {
              detail: `${table.name} > ${SQL_DDL_LIMITS.maxColumnsPerTable}`,
            })
          }
          totalColumns += 1
          if (totalColumns > SQL_DDL_LIMITS.maxTotalColumns) {
            throw new SqlDdlWorkbenchError("tooManyColumns", {
              detail: `${SQL_DDL_LIMITS.maxTotalColumns}`,
            })
          }

          const typeDef = isRecord(def.definition) ? def.definition : {}
          const formatted = formatRawType(typeDef)
          const mapped = mapRawTypeToCanonical(formatted.dataType, formatted.enumValues)

          const nullableNode = isRecord(def.nullable) ? def.nullable : null
          const nullableStr = nullableNode
            ? String(nullableNode.value ?? nullableNode.type ?? "").toLowerCase()
            : ""
          const isNotNull = nullableStr === "not null"
          const explicitNullable = nullableStr === "null"

          const isPrimaryKey = Boolean(def.primary_key)
          const isUnique = Boolean(def.unique || def.unique_or_primary === "unique")
          const isIdentity =
            isRecord(def.identity) ||
            (typeof def.auto_increment === "string" && def.auto_increment.length > 0) ||
            Boolean(def.auto_increment) ||
            mapped.isSerial

          const defaultValue = extractDefaultExpr(def.default_val)
          const comment = isRecord(def.comment) ? extractStringLiteral(def.comment.value) : null

          const col: SqlColumn = {
            name: colName,
            rawType: formatted.rawType,
            canonicalType: mapped.canonicalType,
            length: formatted.length,
            scale: formatted.scale,
            unsigned: formatted.unsigned,
            isArray: mapped.isArray,
            nullable: explicitNullable ? true : isPrimaryKey ? false : !isNotNull,
            explicitNullable,
            isPrimaryKey,
            isUnique,
            isAutoIncrement: isIdentity,
            isForeignKey: false,
            defaultValue,
            comment,
            enumValues: formatted.enumValues,
          }
          table.columns.push(col)

          if (isPrimaryKey && !table.primaryKeyColumns.includes(colName)) {
            table.primaryKeyColumns.push(colName)
          }
          if (isUnique) {
            addIndexToTable(table, {
              name: `uq_${table.name}_${colName}`,
              tableName: table.name,
              columns: [colName],
              unique: true,
              source: "inline",
            })
          }

          if (isRecord(def.reference_definition)) {
            const refTable = extractTableRef(def.reference_definition.table)
            const refCols = extractColumnList(def.reference_definition.definition)
            if (refTable) {
              const actions = parseReferenceActions(def.reference_definition)
              addForeignKey(
                table.name,
                [colName],
                refTable.table,
                refCols.length > 0 ? refCols : ["id"],
                null,
                actions.onDelete,
                actions.onUpdate,
              )
            }
          }
          continue
        }

        if (resource === "constraint") {
          const constraintType = String(def.constraint_type ?? "").toLowerCase()
          const cols = extractColumnList(def.definition)
          const constraintName = extractIdentifier(def.constraint ?? def.index)

          if (constraintType.includes("primary")) {
            for (const c of cols) {
              if (!table.primaryKeyColumns.includes(c)) {
                table.primaryKeyColumns.push(c)
              }
              const targetCol = table.columns.find((col) => col.name.toLowerCase() === c.toLowerCase())
              if (targetCol) {
                targetCol.isPrimaryKey = true
                if (!targetCol.explicitNullable) {
                  targetCol.nullable = false
                }
              }
            }
          } else if (constraintType.includes("unique")) {
            if (cols.length === 1) {
              const targetCol = table.columns.find(
                (col) => col.name.toLowerCase() === cols[0].toLowerCase(),
              )
              if (targetCol) targetCol.isUnique = true
            }
            addIndexToTable(table, {
              name: constraintName ?? `uq_${table.name}_${cols.join("_")}`,
              tableName: table.name,
              columns: cols,
              unique: true,
              source: "table",
            })
          } else if (constraintType.includes("foreign") && isRecord(def.reference_definition)) {
            const refTable = extractTableRef(def.reference_definition.table)
            const refCols = extractColumnList(def.reference_definition.definition)
            if (refTable) {
              const actions = parseReferenceActions(def.reference_definition)
              addForeignKey(
                table.name,
                cols,
                refTable.table,
                refCols.length > 0 ? refCols : ["id"],
                constraintName,
                actions.onDelete,
                actions.onUpdate,
              )
            }
          }
          continue
        }

        if (resource === "index") {
          const cols = extractColumnList(def.definition)
          const idxName = extractIdentifier(def.index) ?? `idx_${table.name}_${cols.join("_")}`
          const isUnique =
            String(def.index_type ?? def.keyword ?? "")
              .toLowerCase()
              .includes("unique")
          addIndexToTable(table, {
            name: idxName,
            tableName: table.name,
            columns: cols,
            unique: isUnique,
            source: "table",
          })
        }
      }

      tablesByLower.set(lowerName, table)
      tableOrder.push(table)
      continue
    }

    // 2. ALTER TABLE ... ADD CONSTRAINT / INDEX
    if (stmtType === "alter") {
      const tableRef = extractTableRef(stmt.table)
      if (!tableRef) continue
      const table = tablesByLower.get(tableRef.table.toLowerCase())
      const exprs = Array.isArray(stmt.expr) ? stmt.expr : []

      for (const expr of exprs) {
        if (!isRecord(expr)) continue
        const action = String(expr.action ?? "").toLowerCase()
        if (action !== "add") continue

        const def = isRecord(expr.create_definitions) ? expr.create_definitions : null
        if (!def) continue

        const constraintType = String(def.constraint_type ?? "").toLowerCase()
        const cols = extractColumnList(def.definition)
        const constraintName = extractIdentifier(def.constraint ?? def.index)

        if (constraintType.includes("foreign") && isRecord(def.reference_definition)) {
          const refTable = extractTableRef(def.reference_definition.table)
          const refCols = extractColumnList(def.reference_definition.definition)
          if (refTable) {
            const actions = parseReferenceActions(def.reference_definition)
            addForeignKey(
              table?.name ?? tableRef.table,
              cols,
              refTable.table,
              refCols.length > 0 ? refCols : ["id"],
              constraintName,
              actions.onDelete,
              actions.onUpdate,
            )
          }
        } else if (table && constraintType.includes("primary")) {
          for (const c of cols) {
            if (!table.primaryKeyColumns.includes(c)) table.primaryKeyColumns.push(c)
            const targetCol = table.columns.find((col) => col.name.toLowerCase() === c.toLowerCase())
            if (targetCol) {
              targetCol.isPrimaryKey = true
              if (!targetCol.explicitNullable) targetCol.nullable = false
            }
          }
        } else if (table && constraintType.includes("unique")) {
          addIndexToTable(table, {
            name: constraintName ?? `uq_${table.name}_${cols.join("_")}`,
            tableName: table.name,
            columns: cols,
            unique: true,
            source: "table",
          })
        } else if (table && String(def.resource ?? "").toLowerCase() === "index") {
          addIndexToTable(table, {
            name: constraintName ?? `idx_${table.name}_${cols.join("_")}`,
            tableName: table.name,
            columns: cols,
            unique: false,
            source: "table",
          })
        }
      }
      continue
    }

    // 3. CREATE [UNIQUE] INDEX
    if (stmtType === "create" && keyword === "index") {
      const tableRef = extractTableRef(stmt.table)
      if (!tableRef) continue
      const table = tablesByLower.get(tableRef.table.toLowerCase())
      if (!table) continue
      const cols = extractColumnList(stmt.index_columns)
      const idxName = extractIdentifier(stmt.index) ?? `idx_${table.name}_${cols.join("_")}`
      const isUnique = String(stmt.index_type ?? "").toLowerCase().includes("unique")
      addIndexToTable(table, {
        name: idxName,
        tableName: table.name,
        columns: cols,
        unique: isUnique,
        source: "create-index",
      })
      continue
    }

    // 4. PostgreSQL COMMENT ON TABLE / COLUMN
    if (stmtType === "comment" && isRecord(stmt.target)) {
      const targetType = String(stmt.target.type ?? "").toLowerCase()
      const commentVal = extractStringLiteral(stmt.expr)
      if (!commentVal) continue

      if (targetType === "table") {
        const ref = extractTableRef(stmt.target.name)
        const table = ref ? tablesByLower.get(ref.table.toLowerCase()) : undefined
        if (table) table.comment = commentVal
      } else if (targetType === "column" && isRecord(stmt.target.name)) {
        const tName = extractIdentifier(stmt.target.name.table)
        const cName = extractIdentifier(stmt.target.name.column)
        const table = tName ? tablesByLower.get(tName.toLowerCase()) : undefined
        const col = table?.columns.find((item) => item.name.toLowerCase() === cName?.toLowerCase())
        if (col) col.comment = commentVal
      }
    }
  }

  if (tableOrder.length === 0) {
    throw new SqlDdlWorkbenchError("noTablesFound")
  }

  // Reconcile FK column badges, canonical target table casing, and cardinality
  for (const fk of foreignKeys) {
    const srcTable = tablesByLower.get(fk.sourceTable.toLowerCase())
    const dstTable = tablesByLower.get(fk.targetTable.toLowerCase())

    if (srcTable) {
      fk.sourceTable = srcTable.name
      for (const srcColName of fk.sourceColumns) {
        const col = srcTable.columns.find((c) => c.name.toLowerCase() === srcColName.toLowerCase())
        if (col) col.isForeignKey = true
      }

      const srcColsLower = fk.sourceColumns.map((c) => c.toLowerCase())
      const matchesPk =
        srcTable.primaryKeyColumns.length === srcColsLower.length &&
        srcColsLower.every((c, i) => srcTable.primaryKeyColumns[i]?.toLowerCase() === c)
      const matchesUnique = srcTable.indexes.some(
        (idx) =>
          idx.unique &&
          idx.columns.length === srcColsLower.length &&
          srcColsLower.every((c, i) => idx.columns[i]?.toLowerCase() === c),
      )
      fk.cardinality = matchesPk || matchesUnique ? "1:1" : "N:1"
    }

    if (dstTable) {
      fk.targetTable = dstTable.name
    }
  }

  let primaryKeyCount = 0
  let indexCount = 0
  for (const t of tableOrder) {
    if (t.primaryKeyColumns.length > 0) primaryKeyCount += 1
    indexCount += t.indexes.length
  }

  return {
    dialect,
    tables: tableOrder,
    foreignKeys,
    warnings,
    stats: {
      tableCount: tableOrder.length,
      columnCount: totalColumns,
      foreignKeyCount: foreignKeys.length,
      indexCount,
      primaryKeyCount,
    },
  }
}

// ============================================================================
// Deterministic Layered ER Diagram Layout
// ============================================================================

export interface LaidOutErNode {
  table: SqlTable
  x: number
  y: number
  width: number
  height: number
  layer: number
}

export interface LaidOutErEdge {
  fk: SqlForeignKey
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  label: string
}

export interface LaidOutErDiagram {
  direction: ErLayoutDirection
  nodes: LaidOutErNode[]
  nodesByTable: Map<string, LaidOutErNode>
  edges: LaidOutErEdge[]
  bounds: {
    minX: number
    minY: number
    maxX: number
    maxY: number
    width: number
    height: number
  }
}

const NODE_HEADER_HEIGHT = 40
const NODE_ROW_HEIGHT = 26
const NODE_PADDING_BOTTOM = 10
const NODE_MIN_WIDTH = 268
const NODE_MAX_WIDTH = 360
const LAYER_GAP_X = 110
const NODE_GAP_Y = 44
const LAYER_GAP_Y = 96
const NODE_GAP_X = 56
const DIAGRAM_PADDING = 36

function measureTableNode(table: SqlTable): { width: number; height: number } {
  let maxCharLen = table.name.length + 6
  for (const col of table.columns) {
    const badgesLen =
      (col.isPrimaryKey ? 3 : 0) +
      (col.isForeignKey ? 3 : 0) +
      (col.isUnique ? 3 : 0) +
      (!col.nullable ? 3 : 0)
    const rowLen = col.name.length + Math.min(col.rawType.length, 22) + badgesLen + 6
    if (rowLen > maxCharLen) maxCharLen = rowLen
  }
  const width = Math.max(NODE_MIN_WIDTH, Math.min(NODE_MAX_WIDTH, Math.round(maxCharLen * 7.2 + 34)))
  const rowCount = Math.max(1, table.columns.length)
  const height = NODE_HEADER_HEIGHT + rowCount * NODE_ROW_HEIGHT + NODE_PADDING_BOTTOM
  return { width, height }
}

export function layoutErDiagram(
  schema: SqlSchemaModel,
  direction: ErLayoutDirection = "LR",
): LaidOutErDiagram {
  const tableNames = schema.tables.map((t) => t.name)
  const knownTables = new Set(tableNames)

  // Parent (referenced) -> Child (referencing) directed edges for layering
  const parentsOf = new Map<string, Set<string>>()
  const childrenOf = new Map<string, Set<string>>()
  for (const name of tableNames) {
    parentsOf.set(name, new Set())
    childrenOf.set(name, new Set())
  }

  for (const fk of schema.foreignKeys) {
    if (
      fk.sourceTable !== fk.targetTable &&
      knownTables.has(fk.sourceTable) &&
      knownTables.has(fk.targetTable)
    ) {
      parentsOf.get(fk.sourceTable)?.add(fk.targetTable)
      childrenOf.get(fk.targetTable)?.add(fk.sourceTable)
    }
  }

  // Deterministic longest-path layering with cycle protection
  const layers = new Map<string, number>()
  const visiting = new Set<string>()

  const computeLayer = (name: string): number => {
    const cached = layers.get(name)
    if (cached !== undefined) return cached
    if (visiting.has(name)) return 0

    visiting.add(name)
    let best = 0
    const parents = [...(parentsOf.get(name) ?? [])].sort()
    for (const parent of parents) {
      if (!visiting.has(parent)) {
        best = Math.max(best, computeLayer(parent) + 1)
      }
    }
    visiting.delete(name)
    layers.set(name, best)
    return best
  }

  for (const name of tableNames) {
    computeLayer(name)
  }

  // Group tables by layer with deterministic ordering (higher out-degree first, then alphabetical)
  const layerBuckets = new Map<number, SqlTable[]>()
  for (const table of schema.tables) {
    const layer = layers.get(table.name) ?? 0
    const bucket = layerBuckets.get(layer) ?? []
    bucket.push(table)
    layerBuckets.set(layer, bucket)
  }

  const sortedLayerIndices = [...layerBuckets.keys()].sort((a, b) => a - b)
  const measured = new Map<string, { width: number; height: number }>()
  for (const table of schema.tables) {
    measured.set(table.name, measureTableNode(table))
  }

  const nodes: LaidOutErNode[] = []
  const nodesByTable = new Map<string, LaidOutErNode>()

  if (direction === "LR") {
    let cursorX = DIAGRAM_PADDING
    for (const layerIdx of sortedLayerIndices) {
      const bucket = layerBuckets.get(layerIdx) ?? []
      bucket.sort((a, b) => {
        const degDiff = (childrenOf.get(b.name)?.size ?? 0) - (childrenOf.get(a.name)?.size ?? 0)
        return degDiff !== 0 ? degDiff : a.name.localeCompare(b.name)
      })
      let maxColWidth = NODE_MIN_WIDTH
      let cursorY = DIAGRAM_PADDING
      for (const table of bucket) {
        const size = measured.get(table.name) ?? { width: NODE_MIN_WIDTH, height: 120 }
        maxColWidth = Math.max(maxColWidth, size.width)
        const node: LaidOutErNode = {
          table,
          x: cursorX,
          y: cursorY,
          width: size.width,
          height: size.height,
          layer: layerIdx,
        }
        nodes.push(node)
        nodesByTable.set(table.name, node)
        cursorY += size.height + NODE_GAP_Y
      }
      cursorX += maxColWidth + LAYER_GAP_X
    }
  } else {
    let cursorY = DIAGRAM_PADDING
    for (const layerIdx of sortedLayerIndices) {
      const bucket = layerBuckets.get(layerIdx) ?? []
      bucket.sort((a, b) => {
        const degDiff = (childrenOf.get(b.name)?.size ?? 0) - (childrenOf.get(a.name)?.size ?? 0)
        return degDiff !== 0 ? degDiff : a.name.localeCompare(b.name)
      })
      let maxRowHeight = 120
      let cursorX = DIAGRAM_PADDING
      for (const table of bucket) {
        const size = measured.get(table.name) ?? { width: NODE_MIN_WIDTH, height: 120 }
        maxRowHeight = Math.max(maxRowHeight, size.height)
        const node: LaidOutErNode = {
          table,
          x: cursorX,
          y: cursorY,
          width: size.width,
          height: size.height,
          layer: layerIdx,
        }
        nodes.push(node)
        nodesByTable.set(table.name, node)
        cursorX += size.width + NODE_GAP_X
      }
      cursorY += maxRowHeight + LAYER_GAP_Y
    }
  }

  const edges: LaidOutErEdge[] = []
  for (const fk of schema.foreignKeys) {
    const src = nodesByTable.get(fk.sourceTable)
    const dst = nodesByTable.get(fk.targetTable)
    if (!src || !dst) continue

    const srcColIdx = Math.max(
      0,
      src.table.columns.findIndex(
        (c) => c.name.toLowerCase() === (fk.sourceColumns[0] ?? "").toLowerCase(),
      ),
    )
    const dstColIdx = Math.max(
      0,
      dst.table.columns.findIndex(
        (c) => c.name.toLowerCase() === (fk.targetColumns[0] ?? "").toLowerCase(),
      ),
    )

    const srcRowY = src.y + NODE_HEADER_HEIGHT + srcColIdx * NODE_ROW_HEIGHT + NODE_ROW_HEIGHT / 2
    const dstRowY = dst.y + NODE_HEADER_HEIGHT + dstColIdx * NODE_ROW_HEIGHT + NODE_ROW_HEIGHT / 2

    let sourceX: number
    let sourceY: number
    let targetX: number
    let targetY: number

    if (direction === "LR") {
      if (src.x >= dst.x + dst.width) {
        sourceX = src.x
        targetX = dst.x + dst.width
      } else if (dst.x >= src.x + src.width) {
        sourceX = src.x + src.width
        targetX = dst.x
      } else {
        sourceX = src.x + src.width
        targetX = dst.x + dst.width
      }
      sourceY = srcRowY
      targetY = dstRowY
    } else {
      sourceX = src.x + src.width / 2
      targetX = dst.x + dst.width / 2
      if (src.y >= dst.y + dst.height) {
        sourceY = src.y
        targetY = dst.y + dst.height
      } else {
        sourceY = src.y + src.height
        targetY = dst.y
      }
    }

    const label = `${fk.cardinality} · ${fk.sourceColumns.join(",")} → ${fk.targetColumns.join(",")}`
    edges.push({ fk, sourceX, sourceY, targetX, targetY, label })
  }

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const node of nodes) {
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + node.width)
    maxY = Math.max(maxY, node.y + node.height)
  }

  if (!Number.isFinite(minX)) {
    minX = 0
    minY = 0
    maxX = 400
    maxY = 240
  }

  return {
    direction,
    nodes,
    nodesByTable,
    edges,
    bounds: {
      minX: Math.max(0, minX - DIAGRAM_PADDING),
      minY: Math.max(0, minY - DIAGRAM_PADDING),
      maxX: maxX + DIAGRAM_PADDING,
      maxY: maxY + DIAGRAM_PADDING,
      width: Math.max(320, maxX - minX + DIAGRAM_PADDING * 2),
      height: Math.max(200, maxY - minY + DIAGRAM_PADDING * 2),
    },
  }
}

// ============================================================================
// Pure Vector XML-Escaped ER SVG Exporter
// ============================================================================

export interface ErSvgTheme {
  surface: string
  cardBg: string
  headerBg: string
  border: string
  primary: string
  primaryContainer: string
  onPrimaryContainer: string
  secondaryContainer: string
  onSecondaryContainer: string
  tertiaryContainer: string
  onTertiaryContainer: string
  text: string
  mutedText: string
  edgeStroke: string
}

export const DEFAULT_ER_SVG_THEME: ErSvgTheme = {
  surface: "#f8f9fc",
  cardBg: "#ffffff",
  headerBg: "#eef2f9",
  border: "#cbd5e1",
  primary: "#2563eb",
  primaryContainer: "#dbeafe",
  onPrimaryContainer: "#1e3a8a",
  secondaryContainer: "#e2e8f0",
  onSecondaryContainer: "#1e293b",
  tertiaryContainer: "#fef3c7",
  onTertiaryContainer: "#78350f",
  text: "#0f172a",
  mutedText: "#475569",
  edgeStroke: "#64748b",
}

export function resolveErSvgTheme(element: HTMLElement | null): ErSvgTheme {
  if (typeof window === "undefined" || !element) return DEFAULT_ER_SVG_THEME
  const style = window.getComputedStyle(element)
  const read = (token: string, fallback: string) => style.getPropertyValue(token).trim() || fallback
  return {
    surface: read("--md-sys-color-surface", DEFAULT_ER_SVG_THEME.surface),
    cardBg: read("--md-sys-color-surface-container-lowest", DEFAULT_ER_SVG_THEME.cardBg),
    headerBg: read("--md-sys-color-surface-container-high", DEFAULT_ER_SVG_THEME.headerBg),
    border: read("--md-sys-color-outline-variant", DEFAULT_ER_SVG_THEME.border),
    primary: read("--md-sys-color-primary", DEFAULT_ER_SVG_THEME.primary),
    primaryContainer: read("--md-sys-color-primary-container", DEFAULT_ER_SVG_THEME.primaryContainer),
    onPrimaryContainer: read(
      "--md-sys-color-on-primary-container",
      DEFAULT_ER_SVG_THEME.onPrimaryContainer,
    ),
    secondaryContainer: read(
      "--md-sys-color-secondary-container",
      DEFAULT_ER_SVG_THEME.secondaryContainer,
    ),
    onSecondaryContainer: read(
      "--md-sys-color-on-secondary-container",
      DEFAULT_ER_SVG_THEME.onSecondaryContainer,
    ),
    tertiaryContainer: read(
      "--md-sys-color-tertiary-container",
      DEFAULT_ER_SVG_THEME.tertiaryContainer,
    ),
    onTertiaryContainer: read(
      "--md-sys-color-on-tertiary-container",
      DEFAULT_ER_SVG_THEME.onTertiaryContainer,
    ),
    text: read("--md-sys-color-on-surface", DEFAULT_ER_SVG_THEME.text),
    mutedText: read("--md-sys-color-on-surface-variant", DEFAULT_ER_SVG_THEME.mutedText),
    edgeStroke: read("--md-sys-color-outline", DEFAULT_ER_SVG_THEME.edgeStroke),
  }
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`
}

export function planErPngExportDimensions(
  width: number,
  height: number,
  requestedScale = 2,
): { width: number; height: number; effectiveScale: number; downscaled: boolean } {
  const safeW = Math.max(1, Math.ceil(width))
  const safeH = Math.max(1, Math.ceil(height))
  let scale = requestedScale

  if (safeW * scale > SQL_DDL_LIMITS.maxPngDimension) {
    scale = Math.min(scale, SQL_DDL_LIMITS.maxPngDimension / safeW)
  }
  if (safeH * scale > SQL_DDL_LIMITS.maxPngDimension) {
    scale = Math.min(scale, SQL_DDL_LIMITS.maxPngDimension / safeH)
  }
  if (safeW * safeH * scale * scale > SQL_DDL_LIMITS.maxPngPixels) {
    scale = Math.min(scale, Math.sqrt(SQL_DDL_LIMITS.maxPngPixels / (safeW * safeH)))
  }

  const effectiveScale = Math.max(0.25, Math.round(scale * 100) / 100)
  return {
    width: Math.max(1, Math.round(safeW * effectiveScale)),
    height: Math.max(1, Math.round(safeH * effectiveScale)),
    effectiveScale,
    downscaled: effectiveScale < requestedScale,
  }
}

export function exportErDiagramToSvg(
  layout: LaidOutErDiagram,
  theme: ErSvgTheme = DEFAULT_ER_SVG_THEME,
  options?: { highlightedTables?: ReadonlySet<string> },
): string {
  const { width, height, minX, minY } = layout.bounds
  const highlighted = options?.highlightedTables ?? new Set<string>()
  const lines: string[] = []

  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="${Math.floor(minX)} ${Math.floor(minY)} ${Math.ceil(width)} ${Math.ceil(height)}" role="img" aria-label="SQL ER Diagram">`,
  )
  lines.push(`<defs>`)
  lines.push(
    `  <marker id="er-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
  )
  lines.push(`    <path d="M 0 1 L 9 5 L 0 9 z" fill="${escapeXml(theme.primary)}" />`)
  lines.push(`  </marker>`)
  lines.push(`</defs>`)
  lines.push(
    `<rect x="${Math.floor(minX)}" y="${Math.floor(minY)}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" fill="${escapeXml(theme.surface)}" />`,
  )

  // Edges behind cards
  lines.push(`<g id="er-edges" fill="none">`)
  for (const edge of layout.edges) {
    const isSelf = edge.fk.sourceTable === edge.fk.targetTable
    let pathD: string
    let midX: number
    let midY: number

    if (isSelf) {
      const loopOffset = 46
      pathD = `M ${edge.sourceX} ${edge.sourceY} C ${edge.sourceX + loopOffset} ${edge.sourceY - 28}, ${edge.targetX + loopOffset} ${edge.targetY + 28}, ${edge.targetX} ${edge.targetY}`
      midX = edge.sourceX + loopOffset - 6
      midY = (edge.sourceY + edge.targetY) / 2
    } else if (layout.direction === "LR") {
      const dx = Math.max(36, Math.abs(edge.targetX - edge.sourceX) * 0.45)
      const c1x = edge.sourceX <= edge.targetX ? edge.sourceX + dx : edge.sourceX - dx
      const c2x = edge.targetX >= edge.sourceX ? edge.targetX - dx : edge.targetX + dx
      pathD = `M ${edge.sourceX} ${edge.sourceY} C ${c1x} ${edge.sourceY}, ${c2x} ${edge.targetY}, ${edge.targetX} ${edge.targetY}`
      midX = (edge.sourceX + edge.targetX) / 2
      midY = (edge.sourceY + edge.targetY) / 2
    } else {
      const dy = Math.max(32, Math.abs(edge.targetY - edge.sourceY) * 0.45)
      const c1y = edge.sourceY <= edge.targetY ? edge.sourceY + dy : edge.sourceY - dy
      const c2y = edge.targetY >= edge.sourceY ? edge.targetY - dy : edge.targetY + dy
      pathD = `M ${edge.sourceX} ${edge.sourceY} C ${edge.sourceX} ${c1y}, ${edge.targetX} ${c2y}, ${edge.targetX} ${edge.targetY}`
      midX = (edge.sourceX + edge.targetX) / 2
      midY = (edge.sourceY + edge.targetY) / 2
    }

    const badgeText = `${edge.fk.cardinality} ${edge.fk.sourceColumns.join(",")}`
    const badgeWidth = Math.max(44, Math.min(180, badgeText.length * 6.5 + 14))
    lines.push(
      `  <path d="${pathD}" stroke="${escapeXml(theme.edgeStroke)}" stroke-width="1.6" marker-end="url(#er-arrow)" />`,
    )
    lines.push(
      `  <rect x="${(midX - badgeWidth / 2).toFixed(1)}" y="${(midY - 10).toFixed(1)}" width="${badgeWidth.toFixed(1)}" height="20" rx="6" fill="${escapeXml(theme.headerBg)}" stroke="${escapeXml(theme.border)}" stroke-width="1" />`,
    )
    lines.push(
      `  <text x="${midX.toFixed(1)}" y="${(midY + 3.5).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="10" fill="${escapeXml(theme.text)}">${escapeXml(truncateLabel(badgeText, 24))}</text>`,
    )
  }
  lines.push(`</g>`)

  // Table nodes
  lines.push(`<g id="er-tables">`)
  for (const node of layout.nodes) {
    const isHighlighted = highlighted.has(node.table.name)
    const stroke = isHighlighted ? theme.primary : theme.border
    const strokeWidth = isHighlighted ? "2.4" : "1.2"
    lines.push(`  <g transform="translate(${node.x}, ${node.y})">`)
    lines.push(
      `    <rect x="0" y="0" width="${node.width}" height="${node.height}" rx="12" fill="${escapeXml(theme.cardBg)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" />`,
    )
    lines.push(
      `    <path d="M 12 0 H ${node.width - 12} Q ${node.width} 0 ${node.width} 12 V ${NODE_HEADER_HEIGHT} H 0 V 12 Q 0 0 12 0 Z" fill="${escapeXml(theme.headerBg)}" />`,
    )
    lines.push(
      `    <line x1="0" y1="${NODE_HEADER_HEIGHT}" x2="${node.width}" y2="${NODE_HEADER_HEIGHT}" stroke="${escapeXml(theme.border)}" stroke-width="1" />`,
    )
    lines.push(
      `    <text x="12" y="25" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13" font-weight="700" fill="${escapeXml(theme.text)}">${escapeXml(truncateLabel(node.table.name, 28))}</text>`,
    )
    const colCountBadge = `${node.table.columns.length} cols`
    lines.push(
      `    <text x="${node.width - 12}" y="24" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="10" fill="${escapeXml(theme.mutedText)}">${escapeXml(colCountBadge)}</text>`,
    )

    node.table.columns.forEach((col, idx) => {
      const rowTop = NODE_HEADER_HEIGHT + idx * NODE_ROW_HEIGHT
      const textY = rowTop + 17
      if (idx > 0) {
        lines.push(
          `    <line x1="8" y1="${rowTop}" x2="${node.width - 8}" y2="${rowTop}" stroke="${escapeXml(theme.border)}" stroke-opacity="0.45" stroke-width="0.8" />`,
        )
      }

      let cursorX = 10
      const drawBadge = (label: string, bg: string, fg: string) => {
        const w = 22
        lines.push(
          `    <rect x="${cursorX}" y="${rowTop + 5}" width="${w}" height="15" rx="4" fill="${escapeXml(bg)}" />`,
        )
        lines.push(
          `    <text x="${cursorX + w / 2}" y="${rowTop + 15.5}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="8.5" font-weight="700" fill="${escapeXml(fg)}">${escapeXml(label)}</text>`,
        )
        cursorX += w + 4
      }

      if (col.isPrimaryKey) {
        drawBadge("PK", theme.primaryContainer, theme.onPrimaryContainer)
      }
      if (col.isForeignKey) {
        drawBadge("FK", theme.tertiaryContainer, theme.onTertiaryContainer)
      }
      if (col.isUnique && !col.isPrimaryKey) {
        drawBadge("UQ", theme.secondaryContainer, theme.onSecondaryContainer)
      }
      if (!col.nullable && !col.isPrimaryKey) {
        drawBadge("NN", theme.headerBg, theme.mutedText)
      }

      lines.push(
        `    <text x="${cursorX}" y="${textY}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="11.5" fill="${escapeXml(theme.text)}">${escapeXml(truncateLabel(col.name, 20))}</text>`,
      )
      lines.push(
        `    <text x="${node.width - 10}" y="${textY}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="10.5" fill="${escapeXml(theme.mutedText)}">${escapeXml(truncateLabel(col.rawType, 18))}</text>`,
      )
    })

    lines.push(`  </g>`)
  }
  lines.push(`</g>`)
  lines.push(`</svg>`)

  return lines.join("\n")
}

// ============================================================================
// Multi-Target ORM & Strong Type Code Generators
// ============================================================================

export interface OrmGenerateOptions {
  target: OrmTarget
  namingStyle: OrmNamingStyle
  includeComments: boolean
}

const GO_ACRONYMS = new Set(["id", "uuid", "url", "uri", "ip", "http", "https", "api", "sku", "sql", "json", "xml", "html"])

function splitWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function toPascalCase(name: string, goAcronyms = false): string {
  const words = splitWords(name)
  if (words.length === 0) return "Model"
  const joined = words
    .map((word) => {
      const lower = word.toLowerCase()
      if (goAcronyms && GO_ACRONYMS.has(lower)) {
        return lower.toUpperCase()
      }
      return lower[0].toUpperCase() + lower.slice(1)
    })
    .join("")
  return /^[0-9]/.test(joined) ? `T${joined}` : joined
}

export function toCamelCase(name: string): string {
  const pascal = toPascalCase(name)
  const camel = pascal[0].toLowerCase() + pascal.slice(1)
  return /^[0-9]/.test(camel) ? `f${camel}` : camel
}

export function toSnakeCase(name: string): string {
  const words = splitWords(name)
  if (words.length === 0) return "field"
  const snake = words.map((w) => w.toLowerCase()).join("_")
  return /^[0-9]/.test(snake) ? `f_${snake}` : snake
}

function formatFieldName(sqlName: string, style: OrmNamingStyle): string {
  return style === "camelCase" ? toCamelCase(sqlName) : toSnakeCase(sqlName)
}

function singularizePascal(tableName: string): string {
  const pascal = toPascalCase(tableName)
  if (pascal.length > 3 && pascal.endsWith("ies")) {
    return `${pascal.slice(0, -3)}y`
  }
  if (pascal.length > 3 && pascal.endsWith("s") && !pascal.endsWith("ss") && !pascal.endsWith("us")) {
    return pascal.slice(0, -1)
  }
  return pascal
}

function sanitizeComment(comment: string): string {
  return comment.replace(/\r?\n/g, " ").replace(/\*\//g, "* /").trim()
}

function mapPrismaType(col: SqlColumn, enumName?: string): string {
  if (enumName) return enumName
  switch (col.canonicalType) {
    case "bigint":
      return "BigInt"
    case "int":
    case "smallint":
      return "Int"
    case "decimal":
      return "Decimal"
    case "float":
      return "Float"
    case "boolean":
      return "Boolean"
    case "datetime":
    case "date":
      return "DateTime"
    case "json":
      return "Json"
    case "bytes":
      return "Bytes"
    case "uuid":
    case "string":
    case "text":
    case "time":
    case "enum":
    case "unknown":
    default:
      return "String"
  }
}

function mapPrismaReferentialAction(action: string | null): string | null {
  if (!action) return null
  switch (action.toUpperCase()) {
    case "CASCADE":
      return "Cascade"
    case "SET NULL":
      return "SetNull"
    case "SET DEFAULT":
      return "SetDefault"
    case "RESTRICT":
      return "Restrict"
    case "NO ACTION":
      return "NoAction"
    default:
      return null
  }
}

function formatPrismaDefault(col: SqlColumn): string | null {
  if (col.isAutoIncrement) return "@default(autoincrement())"
  const def = col.defaultValue?.trim()
  if (!def) return null
  const upper = def.toUpperCase()
  if (upper === "NULL") return null
  if (upper.includes("CURRENT_TIMESTAMP") || upper === "NOW()") return "@default(now())"
  if (upper.includes("UUID") || upper.includes("GEN_RANDOM_UUID")) return "@default(uuid())"
  if (col.canonicalType === "boolean") {
    if (upper === "TRUE" || upper === "1") return "@default(true)"
    if (upper === "FALSE" || upper === "0") return "@default(false)"
  }
  if (
    col.canonicalType === "int" ||
    col.canonicalType === "bigint" ||
    col.canonicalType === "smallint" ||
    col.canonicalType === "float" ||
    col.canonicalType === "decimal"
  ) {
    const num = Number(def.replace(/^'|'$/g, ""))
    if (Number.isFinite(num)) return `@default(${num})`
  }
  if (def.startsWith("'") && def.endsWith("'")) {
    const inner = def.slice(1, -1).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    return `@default("${inner}")`
  }
  return null
}

function generatePrismaSchema(schema: SqlSchemaModel, options: OrmGenerateOptions): string {
  const lines: string[] = []
  lines.push("generator client {")
  lines.push('  provider = "prisma-client-js"')
  lines.push("}")
  lines.push("")
  lines.push("datasource db {")
  lines.push(`  provider = "${schema.dialect}"`)
  lines.push('  url      = env("DATABASE_URL")')
  lines.push("}")
  lines.push("")

  const enumBlocks: string[] = []
  const enumTypeMap = new Map<string, string>()

  for (const table of schema.tables) {
    for (const col of table.columns) {
      if (col.enumValues && col.enumValues.length > 0) {
        const enumName = `${singularizePascal(table.name)}${toPascalCase(col.name)}`
        enumTypeMap.set(`${table.name}.${col.name}`, enumName)
        const members = col.enumValues
          .map((v) => v.replace(/[^A-Za-z0-9_]/g, "_").replace(/^([0-9])/, "_$1"))
          .filter(Boolean)
        if (members.length > 0) {
          enumBlocks.push(`enum ${enumName} {\n${members.map((m) => `  ${m}`).join("\n")}\n}`)
        }
      }
    }
  }

  const modelNameByTable = new Map<string, string>()
  for (const table of schema.tables) {
    modelNameByTable.set(table.name, singularizePascal(table.name))
  }

  // Group outgoing and incoming FKs per table
  const outgoingByTable = new Map<string, SqlForeignKey[]>()
  const incomingByTable = new Map<string, SqlForeignKey[]>()
  for (const fk of schema.foreignKeys) {
    if (!modelNameByTable.has(fk.sourceTable) || !modelNameByTable.has(fk.targetTable)) continue
    const outList = outgoingByTable.get(fk.sourceTable) ?? []
    outList.push(fk)
    outgoingByTable.set(fk.sourceTable, outList)

    const inList = incomingByTable.get(fk.targetTable) ?? []
    inList.push(fk)
    incomingByTable.set(fk.targetTable, inList)
  }

  // Detect table pairs with >1 FK (or self-ref) requiring explicit relation names
  const pairCounts = new Map<string, number>()
  for (const fk of schema.foreignKeys) {
    const pairKey = [fk.sourceTable, fk.targetTable].sort().join("::")
    pairCounts.set(pairKey, (pairCounts.get(pairKey) ?? 0) + 1)
  }

  for (const table of schema.tables) {
    const modelName = modelNameByTable.get(table.name) ?? singularizePascal(table.name)
    if (options.includeComments && table.comment) {
      lines.push(`/// ${sanitizeComment(table.comment)}`)
    }
    lines.push(`model ${modelName} {`)

    const usedFieldNames = new Set<string>()
    const colFieldMap = new Map<string, string>()
    for (const col of table.columns) {
      const fieldName = formatFieldName(col.name, options.namingStyle)
      colFieldMap.set(col.name, fieldName)
      usedFieldNames.add(fieldName)

      const enumName = enumTypeMap.get(`${table.name}.${col.name}`)
      const baseType = mapPrismaType(col, enumName)
      const typeSuffix = col.isArray ? "[]" : col.nullable ? "?" : ""
      const attrs: string[] = []

      if (col.isPrimaryKey && table.primaryKeyColumns.length === 1) {
        attrs.push("@id")
      }
      if (col.isUnique && !col.isPrimaryKey) {
        attrs.push("@unique")
      }
      const defAttr = formatPrismaDefault(col)
      if (defAttr) attrs.push(defAttr)
      if (fieldName !== col.name) {
        attrs.push(`@map("${col.name}")`)
      }

      if (options.includeComments && col.comment) {
        lines.push(`  /// ${sanitizeComment(col.comment)}`)
      }
      lines.push(`  ${fieldName} ${baseType}${typeSuffix}${attrs.length ? ` ${attrs.join(" ")}` : ""}`)
    }

    // Outgoing relations
    const outgoing = outgoingByTable.get(table.name) ?? []
    for (const fk of outgoing) {
      const targetModel = modelNameByTable.get(fk.targetTable)
      if (!targetModel) continue
      const pairKey = [fk.sourceTable, fk.targetTable].sort().join("::")
      const needsName = (pairCounts.get(pairKey) ?? 0) > 1 || fk.sourceTable === fk.targetTable
      const relName = needsName ? fk.name : null
      const baseRelField = toCamelCase(
        fk.sourceColumns[0]?.replace(/_id$/i, "") || fk.targetTable,
      )
      let relField = usedFieldNames.has(baseRelField) ? `${baseRelField}Rel` : baseRelField
      while (usedFieldNames.has(relField)) relField = `${relField}Ref`
      usedFieldNames.add(relField)

      const firstSrcCol = table.columns.find(
        (c) => c.name.toLowerCase() === fk.sourceColumns[0]?.toLowerCase(),
      )
      const optionalMark = firstSrcCol?.nullable ? "?" : ""

      const fieldsList = fk.sourceColumns.map((c) => colFieldMap.get(c) ?? formatFieldName(c, options.namingStyle))
      const refsList = fk.targetColumns.map((c) => formatFieldName(c, options.namingStyle))
      const relParts: string[] = []
      if (relName) relParts.push(`"${relName}"`)
      relParts.push(`fields: [${fieldsList.join(", ")}]`)
      relParts.push(`references: [${refsList.join(", ")}]`)
      const onDelete = mapPrismaReferentialAction(fk.onDelete)
      const onUpdate = mapPrismaReferentialAction(fk.onUpdate)
      if (onDelete) relParts.push(`onDelete: ${onDelete}`)
      if (onUpdate) relParts.push(`onUpdate: ${onUpdate}`)

      lines.push(`  ${relField} ${targetModel}${optionalMark} @relation(${relParts.join(", ")})`)
    }

    // Incoming inverse relations
    const incoming = incomingByTable.get(table.name) ?? []
    for (const fk of incoming) {
      const sourceModel = modelNameByTable.get(fk.sourceTable)
      if (!sourceModel) continue
      const pairKey = [fk.sourceTable, fk.targetTable].sort().join("::")
      const needsName = (pairCounts.get(pairKey) ?? 0) > 1 || fk.sourceTable === fk.targetTable
      const baseInverse = toCamelCase(fk.sourceTable)
      let invField = usedFieldNames.has(baseInverse)
        ? `${baseInverse}By${toPascalCase(fk.sourceColumns[0] ?? "ref")}`
        : baseInverse
      while (usedFieldNames.has(invField)) invField = `${invField}List`
      usedFieldNames.add(invField)

      const typeExpr = fk.cardinality === "1:1" ? `${sourceModel}?` : `${sourceModel}[]`
      const relAttr = needsName ? ` @relation("${fk.name}")` : ""
      lines.push(`  ${invField} ${typeExpr}${relAttr}`)
    }

    // Table-level attributes
    if (table.primaryKeyColumns.length > 1) {
      const pkFields = table.primaryKeyColumns.map((c) => colFieldMap.get(c) ?? formatFieldName(c, options.namingStyle))
      lines.push(`  @@id([${pkFields.join(", ")}])`)
    }
    for (const idx of table.indexes) {
      if (idx.source === "inline") continue
      const idxFields = idx.columns.map((c) => colFieldMap.get(c) ?? formatFieldName(c, options.namingStyle))
      if (idx.unique) {
        lines.push(`  @@unique([${idxFields.join(", ")}], map: "${idx.name}")`)
      } else {
        lines.push(`  @@index([${idxFields.join(", ")}], map: "${idx.name}")`)
      }
    }
    if (modelName !== table.name) {
      lines.push(`  @@map("${table.name}")`)
    }

    lines.push("}")
    lines.push("")
  }

  if (enumBlocks.length > 0) {
    lines.push(...enumBlocks)
  }

  return lines.join("\n").trim() + "\n"
}

function mapDrizzleColumnExpr(
  col: SqlColumn,
  dialect: SqlDialect,
  imports: Set<string>,
): string {
  const colLit = JSON.stringify(col.name)
  if (dialect === "postgresql") {
    switch (col.canonicalType) {
      case "bigint":
        if (col.isAutoIncrement) {
          imports.add("bigserial")
          return `bigserial(${colLit}, { mode: "number" })`
        }
        imports.add("bigint")
        return `bigint(${colLit}, { mode: "number" })`
      case "int":
        if (col.isAutoIncrement) {
          imports.add("serial")
          return `serial(${colLit})`
        }
        imports.add("integer")
        return `integer(${colLit})`
      case "smallint":
        imports.add("smallint")
        return `smallint(${colLit})`
      case "decimal":
        imports.add("numeric")
        return col.length !== undefined
          ? `numeric(${colLit}, { precision: ${col.length}${col.scale !== undefined ? `, scale: ${col.scale}` : ""} })`
          : `numeric(${colLit})`
      case "float":
        imports.add("doublePrecision")
        return `doublePrecision(${colLit})`
      case "boolean":
        imports.add("boolean")
        return `boolean(${colLit})`
      case "uuid":
        imports.add("uuid")
        return `uuid(${colLit})`
      case "date":
        imports.add("date")
        return `date(${colLit})`
      case "time":
        imports.add("time")
        return `time(${colLit})`
      case "datetime":
        imports.add("timestamp")
        return col.rawType.includes("TZ") || col.rawType.includes("WITH TIME ZONE")
          ? `timestamp(${colLit}, { withTimezone: true })`
          : `timestamp(${colLit})`
      case "json":
        imports.add("jsonb")
        return `jsonb(${colLit})`
      case "bytes":
        imports.add("bytea")
        return `bytea(${colLit})`
      case "string":
        imports.add("varchar")
        return col.length !== undefined
          ? `varchar(${colLit}, { length: ${col.length} })`
          : `varchar(${colLit})`
      default:
        imports.add("text")
        return `text(${colLit})`
    }
  }

  if (dialect === "mysql") {
    switch (col.canonicalType) {
      case "bigint":
        imports.add("bigint")
        return `bigint(${colLit}, { mode: "number"${col.unsigned ? ", unsigned: true" : ""} })`
      case "int":
        imports.add("int")
        return col.unsigned ? `int(${colLit}, { unsigned: true })` : `int(${colLit})`
      case "smallint":
        imports.add("smallint")
        return `smallint(${colLit})`
      case "decimal":
        imports.add("decimal")
        return col.length !== undefined
          ? `decimal(${colLit}, { precision: ${col.length}${col.scale !== undefined ? `, scale: ${col.scale}` : ""} })`
          : `decimal(${colLit})`
      case "float":
        imports.add("double")
        return `double(${colLit})`
      case "boolean":
        imports.add("boolean")
        return `boolean(${colLit})`
      case "date":
        imports.add("date")
        return `date(${colLit})`
      case "time":
        imports.add("time")
        return `time(${colLit})`
      case "datetime":
        imports.add("timestamp")
        return `timestamp(${colLit})`
      case "json":
        imports.add("json")
        return `json(${colLit})`
      case "bytes":
        imports.add("varbinary")
        return `varbinary(${colLit}, { length: ${col.length ?? 255} })`
      case "string":
        imports.add("varchar")
        return `varchar(${colLit}, { length: ${col.length ?? 255} })`
      default:
        imports.add("text")
        return `text(${colLit})`
    }
  }

  // sqlite
  switch (col.canonicalType) {
    case "bigint":
    case "int":
    case "smallint":
    case "boolean":
      imports.add("integer")
      return col.canonicalType === "boolean"
        ? `integer(${colLit}, { mode: "boolean" })`
        : `integer(${colLit})`
    case "float":
    case "decimal":
      imports.add("real")
      return `real(${colLit})`
    case "bytes":
      imports.add("blob")
      return `blob(${colLit})`
    default:
      imports.add("text")
      return `text(${colLit})`
  }
}

function generateDrizzleSchema(schema: SqlSchemaModel, options: OrmGenerateOptions): string {
  const pkg =
    schema.dialect === "postgresql"
      ? "drizzle-orm/pg-core"
      : schema.dialect === "mysql"
        ? "drizzle-orm/mysql-core"
        : "drizzle-orm/sqlite-core"
  const tableFn =
    schema.dialect === "postgresql"
      ? "pgTable"
      : schema.dialect === "mysql"
        ? "mysqlTable"
        : "sqliteTable"

  const imports = new Set<string>([tableFn])
  const tableVarByName = new Map<string, string>()
  for (const t of schema.tables) {
    tableVarByName.set(t.name, toCamelCase(t.name))
  }

  // Order tables so referenced parent tables appear before children when acyclic
  const layout = layoutErDiagram(schema, "LR")
  const orderedTables = layout.nodes.map((n) => n.table)

  const bodyBlocks: string[] = []
  let needsAnyColumnType = false

  for (const table of orderedTables) {
    const varName = tableVarByName.get(table.name) ?? toCamelCase(table.name)
    const block: string[] = []
    if (options.includeComments && table.comment) {
      block.push(`/** ${sanitizeComment(table.comment)} */`)
    }

    const colFieldMap = new Map<string, string>()
    for (const col of table.columns) {
      colFieldMap.set(col.name, formatFieldName(col.name, options.namingStyle))
    }

    const colLines: string[] = []
    for (const col of table.columns) {
      const fieldName = colFieldMap.get(col.name) ?? formatFieldName(col.name, options.namingStyle)
      let expr = mapDrizzleColumnExpr(col, schema.dialect, imports)
      if (col.isArray && schema.dialect === "postgresql") {
        expr += ".array()"
      }
      if (col.isPrimaryKey && table.primaryKeyColumns.length === 1) {
        if (schema.dialect === "sqlite" && col.isAutoIncrement) {
          expr += ".primaryKey({ autoIncrement: true })"
        } else {
          expr += ".primaryKey()"
          if (schema.dialect === "mysql" && col.isAutoIncrement) {
            expr += ".autoincrement()"
          }
        }
      } else if (schema.dialect === "mysql" && col.isAutoIncrement) {
        expr += ".autoincrement()"
      }
      if (!col.nullable && !col.isPrimaryKey) {
        expr += ".notNull()"
      }
      if (col.isUnique && !col.isPrimaryKey) {
        expr += ".unique()"
      }
      if (col.defaultValue) {
        const up = col.defaultValue.toUpperCase()
        if (up.includes("CURRENT_TIMESTAMP") || up === "NOW()") {
          expr += ".defaultNow()"
        } else if (col.defaultValue.startsWith("'") && col.defaultValue.endsWith("'")) {
          expr += `.default(${JSON.stringify(col.defaultValue.slice(1, -1))})`
        } else if (up === "TRUE" || up === "FALSE") {
          expr += `.default(${up.toLowerCase()})`
        } else if (/^-?\d+(\.\d+)?$/.test(col.defaultValue)) {
          expr += `.default(${col.defaultValue})`
        }
      }

      // Single-column foreign key references
      const singleFk = schema.foreignKeys.find(
        (fk) =>
          fk.sourceTable === table.name &&
          fk.sourceColumns.length === 1 &&
          fk.sourceColumns[0].toLowerCase() === col.name.toLowerCase() &&
          tableVarByName.has(fk.targetTable),
      )
      if (singleFk) {
        const targetVar = tableVarByName.get(singleFk.targetTable)!
        const targetColField = formatFieldName(singleFk.targetColumns[0] ?? "id", options.namingStyle)
        const actionOpts: string[] = []
        if (singleFk.onDelete) actionOpts.push(`onDelete: ${JSON.stringify(singleFk.onDelete.toLowerCase())}`)
        if (singleFk.onUpdate) actionOpts.push(`onUpdate: ${JSON.stringify(singleFk.onUpdate.toLowerCase())}`)
        const optsArg = actionOpts.length > 0 ? `, { ${actionOpts.join(", ")} }` : ""
        if (singleFk.targetTable === table.name) {
          needsAnyColumnType = true
          const anyType =
            schema.dialect === "postgresql"
              ? "AnyPgColumn"
              : schema.dialect === "mysql"
                ? "AnyMySqlColumn"
                : "AnySQLiteColumn"
          expr += `.references((): ${anyType} => ${targetVar}.${targetColField}${optsArg})`
        } else {
          expr += `.references(() => ${targetVar}.${targetColField}${optsArg})`
        }
      }

      if (options.includeComments && col.comment) {
        colLines.push(`    /** ${sanitizeComment(col.comment)} */`)
      }
      colLines.push(`    ${fieldName}: ${expr},`)
    }

    const extraEntries: string[] = []
    if (table.primaryKeyColumns.length > 1) {
      imports.add("primaryKey")
      const pkCols = table.primaryKeyColumns.map((c) => `table.${colFieldMap.get(c) ?? formatFieldName(c, options.namingStyle)}`)
      extraEntries.push(`    primaryKey({ columns: [${pkCols.join(", ")}] }),`)
    }
    for (const idx of table.indexes) {
      if (idx.source === "inline") continue
      const fn = idx.unique ? "uniqueIndex" : "index"
      imports.add(fn)
      const colsExpr = idx.columns
        .map((c) => `table.${colFieldMap.get(c) ?? formatFieldName(c, options.namingStyle)}`)
        .join(", ")
      extraEntries.push(`    ${fn}(${JSON.stringify(idx.name)}).on(${colsExpr}),`)
    }

    if (extraEntries.length > 0) {
      block.push(`export const ${varName} = ${tableFn}(`)
      block.push(`  ${JSON.stringify(table.name)},`)
      block.push("  {")
      block.push(...colLines)
      block.push("  },")
      block.push("  (table) => [")
      block.push(...extraEntries)
      block.push("  ],")
      block.push(")")
    } else {
      block.push(`export const ${varName} = ${tableFn}(${JSON.stringify(table.name)}, {`)
      block.push(...colLines)
      block.push("})")
    }

    bodyBlocks.push(block.join("\n"))
  }

  if (needsAnyColumnType) {
    const anyType =
      schema.dialect === "postgresql"
        ? "type AnyPgColumn"
        : schema.dialect === "mysql"
          ? "type AnyMySqlColumn"
          : "type AnySQLiteColumn"
    imports.add(anyType)
  }

  const importList = [...imports].sort().join(", ")
  return `import { ${importList} } from "${pkg}"\n\n${bodyBlocks.join("\n\n")}\n`
}

function mapGoType(col: SqlColumn, imports: Set<string>): string {
  let base: string
  switch (col.canonicalType) {
    case "bigint":
      base = col.unsigned ? "uint64" : "int64"
      break
    case "int":
      base = col.unsigned ? "uint32" : "int32"
      break
    case "smallint":
      base = col.unsigned ? "uint16" : "int16"
      break
    case "decimal":
    case "float":
      base = "float64"
      break
    case "boolean":
      base = "bool"
      break
    case "date":
    case "datetime":
      imports.add("time")
      base = "time.Time"
      break
    case "json":
      imports.add("encoding/json")
      base = "json.RawMessage"
      break
    case "bytes":
      base = "[]byte"
      break
    default:
      base = "string"
      break
  }

  if (col.isArray) return `[]${base}`
  if (col.nullable && base !== "[]byte" && base !== "json.RawMessage") {
    return `*${base}`
  }
  return base
}

function generateGoGorm(schema: SqlSchemaModel, options: OrmGenerateOptions): string {
  const imports = new Set<string>()
  const structs: string[] = []
  const structNameByTable = new Map<string, string>()

  for (const table of schema.tables) {
    structNameByTable.set(table.name, singularizePascal(table.name))
  }

  for (const table of schema.tables) {
    const structName = structNameByTable.get(table.name) ?? singularizePascal(table.name)
    const lines: string[] = []
    if (options.includeComments && table.comment) {
      lines.push(`// ${structName} - ${sanitizeComment(table.comment)}`)
    }
    lines.push(`type ${structName} struct {`)

    for (const col of table.columns) {
      const goField = toPascalCase(col.name, true)
      const goType = mapGoType(col, imports)
      const jsonKey = formatFieldName(col.name, options.namingStyle)
      const gormParts: string[] = [`column:${col.name}`, `type:${col.rawType.toLowerCase()}`]
      if (col.isPrimaryKey) gormParts.push("primaryKey")
      if (col.isAutoIncrement) gormParts.push("autoIncrement")
      if (!col.nullable && !col.isPrimaryKey) gormParts.push("not null")
      if (col.isUnique && !col.isPrimaryKey) gormParts.push("uniqueIndex")
      if (col.defaultValue) {
        const cleanDef = col.defaultValue.replace(/"/g, "'")
        gormParts.push(`default:${cleanDef}`)
      }
      if (options.includeComments && col.comment) {
        lines.push(`\t// ${sanitizeComment(col.comment)}`)
      }
      lines.push(
        `\t${goField} ${goType} \`gorm:"${gormParts.join(";")}" json:"${jsonKey}${col.nullable ? ",omitempty" : ""}"\``,
      )
    }

    // Association fields for outgoing foreign keys
    const outgoing = schema.foreignKeys.filter(
      (fk) => fk.sourceTable === table.name && structNameByTable.has(fk.targetTable),
    )
    for (const fk of outgoing) {
      const targetStruct = structNameByTable.get(fk.targetTable)!
      const assocField = toPascalCase(
        fk.sourceColumns[0]?.replace(/_id$/i, "") || fk.targetTable,
        true,
      )
      const fkGoCol = toPascalCase(fk.sourceColumns[0] ?? "id", true)
      const refGoCol = toPascalCase(fk.targetColumns[0] ?? "id", true)
      const constraints: string[] = []
      if (fk.onUpdate) constraints.push(`OnUpdate:${fk.onUpdate}`)
      if (fk.onDelete) constraints.push(`OnDelete:${fk.onDelete}`)
      const constraintPart = constraints.length > 0 ? `;constraint:${constraints.join(",")}` : ""
      lines.push(
        `\t${assocField} *${targetStruct} \`gorm:"foreignKey:${fkGoCol};references:${refGoCol}${constraintPart}" json:"${formatFieldName(assocField, options.namingStyle)},omitempty"\``,
      )
    }

    lines.push("}")
    lines.push("")
    lines.push(`func (${structName}) TableName() string {`)
    lines.push(`\treturn ${JSON.stringify(table.name)}`)
    lines.push("}")
    structs.push(lines.join("\n"))
  }

  const header: string[] = ["package models", ""]
  if (imports.size > 0) {
    header.push("import (")
    for (const imp of [...imports].sort()) {
      header.push(`\t${JSON.stringify(imp)}`)
    }
    header.push(")")
    header.push("")
  }

  return `${header.join("\n")}${structs.join("\n\n")}\n`
}

function mapTsAndZodType(col: SqlColumn): { tsType: string; zodExpr: string } {
  let tsBase: string
  let zodBase: string

  if (col.enumValues && col.enumValues.length > 0) {
    tsBase = col.enumValues.map((v) => JSON.stringify(v)).join(" | ")
    zodBase = `z.enum([${col.enumValues.map((v) => JSON.stringify(v)).join(", ")}])`
  } else {
    switch (col.canonicalType) {
      case "bigint":
        tsBase = "number"
        zodBase = "z.number().int()"
        break
      case "int":
      case "smallint":
        tsBase = "number"
        zodBase = "z.number().int()"
        break
      case "decimal":
      case "float":
        tsBase = "number"
        zodBase = "z.number()"
        break
      case "boolean":
        tsBase = "boolean"
        zodBase = "z.boolean()"
        break
      case "uuid":
        tsBase = "string"
        zodBase = "z.string().uuid()"
        break
      case "date":
      case "datetime":
        tsBase = "Date"
        zodBase = "z.coerce.date()"
        break
      case "json":
        tsBase = "Record<string, unknown> | unknown[]"
        zodBase = "z.unknown()"
        break
      case "bytes":
        tsBase = "Uint8Array"
        zodBase = "z.instanceof(Uint8Array)"
        break
      default:
        tsBase = "string"
        zodBase = col.length !== undefined ? `z.string().max(${col.length})` : "z.string()"
        break
    }
  }

  if (col.isArray) {
    tsBase = `(${tsBase})[]`
    zodBase = `z.array(${zodBase})`
  }
  if (col.nullable) {
    tsBase = `${tsBase} | null`
    zodBase = `${zodBase}.nullable()`
  }

  return { tsType: tsBase, zodExpr: zodBase }
}

function generateTypeScriptZod(schema: SqlSchemaModel, options: OrmGenerateOptions): string {
  const lines: string[] = ['import { z } from "zod"', ""]

  for (const table of schema.tables) {
    const typeName = singularizePascal(table.name)
    const schemaConst = `${toCamelCase(typeName)}Schema`
    const insertConst = `${toCamelCase(typeName)}InsertSchema`

    if (options.includeComments && table.comment) {
      lines.push(`/** ${sanitizeComment(table.comment)} */`)
    }
    lines.push(`export interface ${typeName} {`)
    for (const col of table.columns) {
      const fieldName = formatFieldName(col.name, options.namingStyle)
      const { tsType } = mapTsAndZodType(col)
      if (options.includeComments && col.comment) {
        lines.push(`  /** ${sanitizeComment(col.comment)} */`)
      }
      lines.push(`  ${fieldName}: ${tsType}`)
    }
    lines.push("}")
    lines.push("")

    lines.push(`export const ${schemaConst} = z.object({`)
    for (const col of table.columns) {
      const fieldName = formatFieldName(col.name, options.namingStyle)
      const { zodExpr } = mapTsAndZodType(col)
      lines.push(`  ${fieldName}: ${zodExpr},`)
    }
    lines.push("})")
    lines.push("")

    lines.push(`export const ${insertConst} = z.object({`)
    for (const col of table.columns) {
      const fieldName = formatFieldName(col.name, options.namingStyle)
      let { zodExpr } = mapTsAndZodType(col)
      if (col.isAutoIncrement || col.defaultValue !== null || col.nullable) {
        zodExpr = `${zodExpr}.optional()`
      }
      lines.push(`  ${fieldName}: ${zodExpr},`)
    }
    lines.push("})")
    lines.push("")
    lines.push(`export type ${typeName}Input = z.infer<typeof ${insertConst}>`)
    lines.push("")
  }

  return lines.join("\n").trim() + "\n"
}

export function generateOrmCode(schema: SqlSchemaModel, options: OrmGenerateOptions): string {
  switch (options.target) {
    case "prisma":
      return generatePrismaSchema(schema, options)
    case "drizzle":
      return generateDrizzleSchema(schema, options)
    case "gorm":
      return generateGoGorm(schema, options)
    case "typescript-zod":
      return generateTypeScriptZod(schema, options)
  }
}

export function getOrmOutputFilename(target: OrmTarget, dialect: SqlDialect): string {
  switch (target) {
    case "prisma":
      return "schema.prisma"
    case "drizzle":
      return `drizzle-${dialect}-schema.ts`
    case "gorm":
      return "models.go"
    case "typescript-zod":
      return "schema.zod.ts"
  }
}

// ============================================================================
// Schema Health Audit & Circular Foreign Key Detection
// ============================================================================

export type AuditSeverity = "error" | "warning" | "info"

export type AuditFindingCode =
  | "missingPrimaryKey"
  | "nullablePrimaryKey"
  | "circularForeignKey"
  | "selfReferencingForeignKey"
  | "unindexedForeignKey"
  | "unresolvedForeignKeyTarget"
  | "wideTable"
  | "duplicateIndex"
  | "missingTableComment"

export interface SchemaAuditFinding {
  id: string
  code: AuditFindingCode
  severity: AuditSeverity
  table: string
  columns?: string[]
  detail?: string
}

export interface SchemaAuditReport {
  score: number
  summary: {
    errorCount: number
    warningCount: number
    infoCount: number
    tableCount: number
    columnCount: number
    foreignKeyCount: number
    indexCount: number
  }
  cycles: string[][]
  findings: SchemaAuditFinding[]
}

export function detectForeignKeyCycles(schema: SqlSchemaModel): string[][] {
  const adjacency = new Map<string, string[]>()
  for (const table of schema.tables) {
    adjacency.set(table.name, [])
  }
  for (const fk of schema.foreignKeys) {
    if (fk.sourceTable === fk.targetTable) continue
    if (!adjacency.has(fk.sourceTable) || !adjacency.has(fk.targetTable)) continue
    const list = adjacency.get(fk.sourceTable)!
    if (!list.includes(fk.targetTable)) {
      list.push(fk.targetTable)
    }
  }
  for (const list of adjacency.values()) {
    list.sort()
  }

  const cycles: string[][] = []
  const seenSignatures = new Set<string>()
  const state = new Map<string, 0 | 1 | 2>()
  const stack: string[] = []

  const dfs = (node: string) => {
    state.set(node, 1)
    stack.push(node)

    for (const next of adjacency.get(node) ?? []) {
      const nextState = state.get(next) ?? 0
      if (nextState === 1) {
        const startIdx = stack.indexOf(next)
        if (startIdx >= 0) {
          const cycleNodes = stack.slice(startIdx)
          // Canonicalize rotation to avoid duplicate cycle reports
          let minPos = 0
          for (let i = 1; i < cycleNodes.length; i += 1) {
            if (cycleNodes[i] < cycleNodes[minPos]) minPos = i
          }
          const rotated = [...cycleNodes.slice(minPos), ...cycleNodes.slice(0, minPos)]
          const sig = rotated.join("->")
          if (!seenSignatures.has(sig)) {
            seenSignatures.add(sig)
            cycles.push([...rotated, rotated[0]])
          }
        }
      } else if (nextState === 0) {
        dfs(next)
      }
    }

    stack.pop()
    state.set(node, 2)
  }

  for (const name of [...adjacency.keys()].sort()) {
    if ((state.get(name) ?? 0) === 0) {
      dfs(name)
    }
  }

  return cycles
}

function isColumnPrefixIndexed(table: SqlTable, cols: readonly string[]): boolean {
  const target = cols.map((c) => c.toLowerCase())
  if (target.length === 0) return true

  const matchesPrefix = (indexCols: readonly string[]) =>
    indexCols.length >= target.length &&
    target.every((c, idx) => indexCols[idx]?.toLowerCase() === c)

  if (matchesPrefix(table.primaryKeyColumns)) return true
  return table.indexes.some((idx) => matchesPrefix(idx.columns))
}

export function auditSqlSchema(schema: SqlSchemaModel): SchemaAuditReport {
  const findings: SchemaAuditFinding[] = []
  const tablesByLower = new Map<string, SqlTable>()
  for (const table of schema.tables) {
    tablesByLower.set(table.name.toLowerCase(), table)
  }

  const addFinding = (
    code: AuditFindingCode,
    severity: AuditSeverity,
    table: string,
    extra?: { columns?: string[]; detail?: string },
  ) => {
    findings.push({
      id: `${code}-${findings.length + 1}`,
      code,
      severity,
      table,
      columns: extra?.columns,
      detail: extra?.detail,
    })
  }

  for (const table of schema.tables) {
    if (table.primaryKeyColumns.length === 0) {
      addFinding("missingPrimaryKey", "error", table.name)
    }

    for (const col of table.columns) {
      if (col.isPrimaryKey && col.explicitNullable) {
        addFinding("nullablePrimaryKey", "error", table.name, { columns: [col.name] })
      }
    }

    if (table.columns.length >= SQL_DDL_LIMITS.wideTableColumnThreshold) {
      addFinding("wideTable", "warning", table.name, { detail: String(table.columns.length) })
    }

    // Detect duplicate indexes covering the exact same column sequence
    const seenIdx = new Map<string, string>()
    for (const idx of table.indexes) {
      const sig = idx.columns.map((c) => c.toLowerCase()).join(",")
      const existing = seenIdx.get(sig)
      if (existing) {
        addFinding("duplicateIndex", "warning", table.name, {
          columns: idx.columns,
          detail: `${existing} / ${idx.name}`,
        })
      } else {
        seenIdx.set(sig, idx.name)
      }
    }

    if (!table.comment) {
      addFinding("missingTableComment", "info", table.name)
    }
  }

  // Foreign key checks
  for (const fk of schema.foreignKeys) {
    const srcTable = tablesByLower.get(fk.sourceTable.toLowerCase())
    const dstTable = tablesByLower.get(fk.targetTable.toLowerCase())

    if (!dstTable) {
      addFinding("unresolvedForeignKeyTarget", "error", fk.sourceTable, {
        columns: fk.sourceColumns,
        detail: `${fk.targetTable}(${fk.targetColumns.join(", ")})`,
      })
    } else {
      const missingRefCols = fk.targetColumns.filter(
        (refCol) => !dstTable.columns.some((c) => c.name.toLowerCase() === refCol.toLowerCase()),
      )
      if (missingRefCols.length > 0) {
        addFinding("unresolvedForeignKeyTarget", "error", fk.sourceTable, {
          columns: fk.sourceColumns,
          detail: `${dstTable.name}(${missingRefCols.join(", ")})`,
        })
      }
    }

    if (fk.sourceTable.toLowerCase() === fk.targetTable.toLowerCase()) {
      addFinding("selfReferencingForeignKey", "info", fk.sourceTable, {
        columns: fk.sourceColumns,
        detail: fk.name,
      })
    }

    if (srcTable && !isColumnPrefixIndexed(srcTable, fk.sourceColumns)) {
      addFinding("unindexedForeignKey", "warning", srcTable.name, {
        columns: fk.sourceColumns,
        detail: fk.name,
      })
    }
  }

  // Multi-table circular FK detection
  const cycles = detectForeignKeyCycles(schema)
  for (const cycle of cycles) {
    addFinding("circularForeignKey", "error", cycle[0] ?? "", {
      detail: cycle.join(" → "),
    })
  }

  let errorCount = 0
  let warningCount = 0
  let infoCount = 0
  for (const item of findings) {
    if (item.severity === "error") errorCount += 1
    else if (item.severity === "warning") warningCount += 1
    else infoCount += 1
  }

  const penalty = errorCount * 18 + warningCount * 7 + Math.min(infoCount, 5) * 2
  const score = Math.max(0, Math.min(100, 100 - penalty))

  return {
    score,
    summary: {
      errorCount,
      warningCount,
      infoCount,
      tableCount: schema.stats.tableCount,
      columnCount: schema.stats.columnCount,
      foreignKeyCount: schema.stats.foreignKeyCount,
      indexCount: schema.stats.indexCount,
    },
    cycles,
    findings,
  }
}

export function serializeSchemaToJson(
  schema: SqlSchemaModel,
  audit: SchemaAuditReport,
): string {
  return JSON.stringify(
    {
      dialect: schema.dialect,
      stats: schema.stats,
      tables: schema.tables,
      foreignKeys: schema.foreignKeys,
      audit: {
        score: audit.score,
        summary: audit.summary,
        cycles: audit.cycles,
        findings: audit.findings,
      },
    },
    null,
    2,
  )
}

// ============================================================================
// 3 Built-in Real-World Multi-Table DDL Presets
// ============================================================================

export interface SqlDdlSamplePreset {
  id: SqlDdlSampleId
  dialect: SqlDialect
  filename: string
  sql: string
}

export const SQL_DDL_SAMPLE_PRESETS: Record<SqlDdlSampleId, SqlDdlSamplePreset> = {
  "ecommerce-mysql": {
    id: "ecommerce-mysql",
    dialect: "mysql",
    filename: "ecommerce-mysql.sql",
    sql: `-- E-Commerce Order & Payment Schema (MySQL 8)
CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'Primary user identifier',
  email VARCHAR(255) NOT NULL UNIQUE COMMENT 'Login email address',
  full_name VARCHAR(120) NOT NULL COMMENT 'Display name',
  tier ENUM('free', 'pro', 'enterprise') NOT NULL DEFAULT 'free',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB COMMENT='Registered storefront customers';

CREATE TABLE categories (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_id INT UNSIGNED NULL COMMENT 'Optional parent category',
  slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
) ENGINE=InnoDB COMMENT='Hierarchical product taxonomy';

CREATE TABLE products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id INT UNSIGNED NOT NULL,
  sku VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  price_decimal DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  stock INT NOT NULL DEFAULT 0,
  is_active TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  KEY idx_products_category (category_id),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='Sellable catalog items';

CREATE TABLE orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  order_no VARCHAR(40) NOT NULL UNIQUE,
  status ENUM('pending', 'paid', 'shipped', 'cancelled') NOT NULL DEFAULT 'pending',
  total_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  placed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_orders_user (user_id)
) ENGINE=InnoDB COMMENT='Customer purchase orders';

ALTER TABLE orders
  ADD CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;

CREATE TABLE order_items (
  order_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL DEFAULT 1,
  unit_price DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (order_id, product_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='Order line items';

CREATE TABLE payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL UNIQUE,
  provider VARCHAR(40) NOT NULL,
  paid_amount DECIMAL(12,2) NOT NULL,
  paid_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='1:1 payment settlement records';

CREATE INDEX idx_order_items_product ON order_items (product_id);`,
  },

  "saas-rbac-pg": {
    id: "saas-rbac-pg",
    dialect: "postgresql",
    filename: "saas-rbac-postgresql.sql",
    sql: `-- Multi-Tenant SaaS RBAC Schema (PostgreSQL 16)
CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  settings JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE organizations IS 'Top-level SaaS tenant workspaces';
COMMENT ON COLUMN organizations.settings IS 'Tenant feature flags and billing preferences';

CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE accounts IS 'Global identity directory across workspaces';

CREATE TABLE roles (
  id BIGSERIAL PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code VARCHAR(64) NOT NULL,
  permissions TEXT[] NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_roles_org_code ON roles (org_id, code);
COMMENT ON TABLE roles IS 'Workspace-scoped RBAC permission roles';

CREATE TABLE memberships (
  id BIGSERIAL PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_memberships_org_account ON memberships (org_id, account_id);
CREATE INDEX idx_memberships_account ON memberships (account_id);
CREATE INDEX idx_memberships_role ON memberships (role_id);

CREATE TABLE api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  key_prefix VARCHAR(16) NOT NULL,
  scopes TEXT[] NOT NULL,
  expires_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_api_keys_org ON api_keys (org_id);`,
  },

  "blog-sqlite": {
    id: "blog-sqlite",
    dialect: "sqlite",
    filename: "blog-content-sqlite.sql",
    sql: `-- Editorial Blog & Tagging Schema (SQLite 3)
CREATE TABLE authors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  bio TEXT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NULL
);

CREATE INDEX idx_posts_author ON posts (author_id);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL
);

CREATE TABLE post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);

CREATE INDEX idx_post_tags_tag ON post_tags (tag_id);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  parent_id INTEGER NULL REFERENCES comments(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_comments_post ON comments (post_id);
CREATE INDEX idx_comments_parent ON comments (parent_id);`,
  },
}
