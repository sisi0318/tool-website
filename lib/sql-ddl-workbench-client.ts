import { createObjectUrl, revokeObjectUrl } from "@/lib/object-url"
import {
  getUtf8ByteLength,
  normalizeAstStatementsToSchema,
  preprocessSqlDdl,
  SQL_DDL_LIMITS,
  SqlDdlWorkbenchError,
  type SqlDialect,
  type SqlSchemaModel,
} from "@/lib/sql-ddl-workbench-tools"

interface SqlParserInstance {
  astify(sql: string): unknown
}

type SqlParserConstructor = new () => SqlParserInstance

interface SqlParserModule {
  Parser?: SqlParserConstructor
  default?: {
    Parser?: SqlParserConstructor
  }
}

const parserCache = new Map<SqlDialect, SqlParserConstructor>()

function resolveParserConstructor(mod: SqlParserModule): SqlParserConstructor {
  const ctor = mod.Parser ?? mod.default?.Parser
  if (typeof ctor !== "function") {
    throw new SqlDdlWorkbenchError("parseError", {
      detail: "SQL parser module did not expose a Parser constructor.",
    })
  }
  return ctor
}

/**
 * Dynamically lazy-load only the selected SQL dialect parser bundle so the page
 * does not ship all three grammar tables (~794 KB) eagerly.
 */
export async function loadSqlParserForDialect(
  dialect: SqlDialect,
): Promise<SqlParserInstance> {
  const cached = parserCache.get(dialect)
  if (cached) {
    return new cached()
  }

  let mod: SqlParserModule
  switch (dialect) {
    case "mysql":
      mod = (await import("node-sql-parser/build/mysql")) as unknown as SqlParserModule
      break
    case "postgresql":
      mod = (await import("node-sql-parser/build/postgresql")) as unknown as SqlParserModule
      break
    case "sqlite":
      mod = (await import("node-sql-parser/build/sqlite")) as unknown as SqlParserModule
      break
  }

  const ctor = resolveParserConstructor(mod)
  parserCache.set(dialect, ctor)
  return new ctor()
}

interface ParserLocationError {
  message?: string
  location?: {
    start?: {
      line?: number
      column?: number
    }
  }
}

export async function parseSqlDdlWithDialect(
  sql: string,
  dialect: SqlDialect,
): Promise<SqlSchemaModel> {
  if (!sql.trim()) {
    throw new SqlDdlWorkbenchError("emptyInput")
  }
  if (getUtf8ByteLength(sql) > SQL_DDL_LIMITS.maxInputBytes) {
    throw new SqlDdlWorkbenchError("inputTooLarge", {
      detail: `${SQL_DDL_LIMITS.maxInputBytes}`,
    })
  }

  const preprocessed = preprocessSqlDdl(sql, dialect)
  const ddlStatements = preprocessed.statements.filter((stmt) => stmt.kind === "ddl")

  if (ddlStatements.length === 0) {
    throw new SqlDdlWorkbenchError("noTablesFound")
  }

  const parser = await loadSqlParserForDialect(dialect)
  const astNodes: unknown[] = []

  for (const stmt of ddlStatements) {
    try {
      const parsed = parser.astify(stmt.sql)
      if (Array.isArray(parsed)) {
        astNodes.push(...parsed)
      } else if (parsed) {
        astNodes.push(parsed)
      }
    } catch (error) {
      const errObj = error as ParserLocationError
      const relLine = errObj?.location?.start?.line ?? 1
      const col = errObj?.location?.start?.column
      throw new SqlDdlWorkbenchError("parseError", {
        line: stmt.startLine + Math.max(0, relLine - 1),
        column: typeof col === "number" ? col : undefined,
        detail: errObj?.message ?? String(error),
      })
    }
  }

  return normalizeAstStatementsToSchema(astNodes, dialect, preprocessed.notices)
}

/**
 * Rasterize a self-contained pure-vector SVG string into a PNG Blob on an
 * offscreen HTMLCanvasElement. Always resets canvas to 1x1 and revokes Object URL
 * inside `finally` to prevent GPU/bitmap memory leaks.
 */
export async function exportErDiagramToPngBlob(
  svgString: string,
  targetWidth: number,
  targetHeight: number,
): Promise<Blob> {
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" })
  const url = createObjectUrl(svgBlob)
  const canvas = document.createElement("canvas")

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.decoding = "async"
      image.onload = () => resolve(image)
      image.onerror = () =>
        reject(new SqlDdlWorkbenchError("pngExportFailed", { detail: "Failed to decode SVG" }))
      image.src = url
    })

    canvas.width = Math.max(1, Math.round(targetWidth))
    canvas.height = Math.max(1, Math.round(targetHeight))
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new SqlDdlWorkbenchError("pngExportFailed", {
        detail: "Canvas 2D context unavailable",
      })
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else
            reject(
              new SqlDdlWorkbenchError("pngExportFailed", {
                detail: "Canvas failed to encode PNG blob",
              }),
            )
        },
        "image/png",
      )
    })
    return pngBlob
  } finally {
    canvas.width = 1
    canvas.height = 1
    revokeObjectUrl(url)
  }
}
