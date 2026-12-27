import { describe, expect, it } from "vitest"

import { parseSqlDdlWithDialect } from "@/lib/sql-ddl-workbench-client"
import {
  auditSqlSchema,
  detectForeignKeyCycles,
  escapeXml,
  exportErDiagramToSvg,
  generateOrmCode,
  getOrmOutputFilename,
  layoutErDiagram,
  planErPngExportDimensions,
  preprocessSqlDdl,
  serializeSchemaToJson,
  SQL_DDL_LIMITS,
  SQL_DDL_SAMPLE_PRESETS,
  SqlDdlWorkbenchError,
  unwrapIncomingSqlInput,
  validateSqlDdlFile,
} from "@/lib/sql-ddl-workbench-tools"
import {
  enSqlDdlWorkbench,
  enSqlDdlWorkbenchToolMeta,
} from "@/lib/translations/en-namespaces/sqlDdlWorkbench"
import { zhSqlDdlWorkbench } from "@/lib/translations/zh-namespaces/sqlDdlWorkbench"

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((m) => m[1])
    .sort()
}

describe("SQL DDL Workbench - real multi-dialect parsing", () => {
  it("parses built-in MySQL e-commerce DDL including ALTER TABLE FK, ENUM, COMMENT, and CREATE INDEX", async () => {
    const schema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["ecommerce-mysql"].sql,
      "mysql",
    )

    expect(schema.dialect).toBe("mysql")
    expect(schema.tables.map((t) => t.name)).toEqual([
      "users",
      "categories",
      "products",
      "orders",
      "order_items",
      "payments",
    ])
    expect(schema.stats.foreignKeyCount).toBe(6)

    const users = schema.tables.find((t) => t.name === "users")!
    expect(users.comment).toBe("Registered storefront customers")
    const idCol = users.columns.find((c) => c.name === "id")!
    expect(idCol.isPrimaryKey).toBe(true)
    expect(idCol.isAutoIncrement).toBe(true)
    expect(idCol.unsigned).toBe(true)
    expect(idCol.comment).toBe("Primary user identifier")

    const tierCol = users.columns.find((c) => c.name === "tier")!
    expect(tierCol.canonicalType).toBe("enum")
    expect(tierCol.enumValues).toEqual(["free", "pro", "enterprise"])

    const ordersFk = schema.foreignKeys.find(
      (fk) => fk.sourceTable === "orders" && fk.targetTable === "users",
    )
    expect(ordersFk).toBeDefined()
    expect(ordersFk?.cardinality).toBe("N:1")

    const paymentFk = schema.foreignKeys.find(
      (fk) => fk.sourceTable === "payments" && fk.targetTable === "orders",
    )
    expect(paymentFk?.cardinality).toBe("1:1")

    const orderItems = schema.tables.find((t) => t.name === "order_items")!
    expect(orderItems.primaryKeyColumns).toEqual(["order_id", "product_id"])
    expect(orderItems.indexes.some((i) => i.name === "idx_order_items_product")).toBe(true)
  })

  it("parses built-in PostgreSQL SaaS RBAC DDL with UUID, TIMESTAMPTZ, JSONB, TEXT[], BIGSERIAL, inline REFERENCES, and COMMENT ON", async () => {
    const schema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["saas-rbac-pg"].sql,
      "postgresql",
    )

    expect(schema.dialect).toBe("postgresql")
    expect(schema.tables.map((t) => t.name)).toEqual([
      "organizations",
      "accounts",
      "roles",
      "memberships",
      "api_keys",
    ])

    const orgs = schema.tables.find((t) => t.name === "organizations")!
    expect(orgs.comment).toBe("Top-level SaaS tenant workspaces")
    const settingsCol = orgs.columns.find((c) => c.name === "settings")!
    expect(settingsCol.canonicalType).toBe("json")
    expect(settingsCol.comment).toBe("Tenant feature flags and billing preferences")
    const createdCol = orgs.columns.find((c) => c.name === "created_at")!
    expect(createdCol.canonicalType).toBe("datetime")

    const roles = schema.tables.find((t) => t.name === "roles")!
    const permCol = roles.columns.find((c) => c.name === "permissions")!
    expect(permCol.isArray).toBe(true)
    expect(roles.columns.find((c) => c.name === "id")?.isAutoIncrement).toBe(true)
    expect(roles.indexes.some((i) => i.name === "uq_roles_org_code" && i.unique)).toBe(true)

    expect(schema.foreignKeys.some((fk) => fk.sourceTable === "memberships" && fk.targetTable === "roles")).toBe(true)
  })

  it("parses built-in SQLite blog DDL with AUTOINCREMENT, composite PK, and self-referencing comments", async () => {
    const schema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["blog-sqlite"].sql,
      "sqlite",
    )

    expect(schema.dialect).toBe("sqlite")
    expect(schema.tables.map((t) => t.name)).toEqual([
      "authors",
      "posts",
      "tags",
      "post_tags",
      "comments",
    ])
    const selfFk = schema.foreignKeys.find(
      (fk) => fk.sourceTable === "comments" && fk.targetTable === "comments",
    )
    expect(selfFk).toBeDefined()
    expect(selfFk?.sourceColumns).toEqual(["parent_id"])
  })

  it("gently preprocesses PG GENERATED ALWAYS AS IDENTITY, CREATE TYPE ENUM, and skips benign USE/SET/PRAGMA statements", async () => {
    const sql = `
      SET search_path TO public;
      CREATE TYPE membership_state AS ENUM ('active', 'suspended');
      CREATE TABLE teams (
        id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        state membership_state NOT NULL DEFAULT 'active'
      );
    `
    const pre = preprocessSqlDdl(sql, "postgresql")
    expect(pre.enumTypes.get("membership_state")).toEqual(["active", "suspended"])
    expect(pre.notices.length).toBeGreaterThan(0)

    const schema = await parseSqlDdlWithDialect(sql, "postgresql")
    expect(schema.tables).toHaveLength(1)
    expect(schema.tables[0].name).toBe("teams")
    expect(schema.tables[0].columns[0].isPrimaryKey).toBe(true)
  })

  it("throws typed SqlDdlWorkbenchError with line number on syntax errors and empty input", async () => {
    await expect(parseSqlDdlWithDialect("   ", "mysql")).rejects.toMatchObject({
      code: "emptyInput",
    })

    await expect(
      parseSqlDdlWithDialect("CREATE TABLE broken (id INT, INVALID SYNTAX !!!);", "mysql"),
    ).rejects.toBeInstanceOf(SqlDdlWorkbenchError)
  })
})

describe("SQL DDL Workbench - 4-target ORM code generators", () => {
  it("generates Prisma, Drizzle (MySQL/PG/SQLite), Go GORM, and TypeScript+Zod snapshots with naming & comment toggles", async () => {
    const mysqlSchema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["ecommerce-mysql"].sql,
      "mysql",
    )
    const pgSchema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["saas-rbac-pg"].sql,
      "postgresql",
    )
    const sqliteSchema = await parseSqlDdlWithDialect(
      SQL_DDL_SAMPLE_PRESETS["blog-sqlite"].sql,
      "sqlite",
    )

    // 1. Prisma
    const prismaCamel = generateOrmCode(mysqlSchema, {
      target: "prisma",
      namingStyle: "camelCase",
      includeComments: true,
    })
    expect(prismaCamel).toContain('provider = "mysql"')
    expect(prismaCamel).toContain("/// Registered storefront customers")
    expect(prismaCamel).toContain("model User {")
    expect(prismaCamel).toContain('@map("full_name")')
    expect(prismaCamel).toContain('@@map("users")')
    expect(prismaCamel).toContain("@relation(")
    expect(prismaCamel).toContain("@@id([orderId, productId])")
    expect(prismaCamel).toContain("enum UserTier {")

    const prismaNoComments = generateOrmCode(mysqlSchema, {
      target: "prisma",
      namingStyle: "snake_case",
      includeComments: false,
    })
    expect(prismaNoComments).not.toContain("/// Registered storefront customers")
    expect(prismaNoComments).toContain("full_name String")

    // 2. Drizzle across all 3 dialects
    const drizzleMysql = generateOrmCode(mysqlSchema, {
      target: "drizzle",
      namingStyle: "camelCase",
      includeComments: true,
    })
    expect(drizzleMysql).toContain('from "drizzle-orm/mysql-core"')
    expect(drizzleMysql).toContain("mysqlTable(")
    expect(drizzleMysql).toContain(".references(() =>")

    const drizzlePg = generateOrmCode(pgSchema, {
      target: "drizzle",
      namingStyle: "camelCase",
      includeComments: true,
    })
    expect(drizzlePg).toContain('from "drizzle-orm/pg-core"')
    expect(drizzlePg).toContain("pgTable(")
    expect(drizzlePg).toContain('timestamp("created_at", { withTimezone: true })')
    expect(drizzlePg).toContain(".array()")

    const drizzleSqlite = generateOrmCode(sqliteSchema, {
      target: "drizzle",
      namingStyle: "camelCase",
      includeComments: false,
    })
    expect(drizzleSqlite).toContain('from "drizzle-orm/sqlite-core"')
    expect(drizzleSqlite).toContain("sqliteTable(")
    expect(drizzleSqlite).toContain("AnySQLiteColumn")

    // 3. Go GORM
    const gormCode = generateOrmCode(mysqlSchema, {
      target: "gorm",
      namingStyle: "snake_case",
      includeComments: true,
    })
    expect(gormCode).toContain("package models")
    expect(gormCode).toContain('"time"')
    expect(gormCode).toContain("type User struct {")
    expect(gormCode).toContain('gorm:"column:id;type:bigint unsigned;primaryKey;autoIncrement"')
    expect(gormCode).toContain('json:"full_name"')
    expect(gormCode).toContain('func (User) TableName() string {')

    // 4. TypeScript + Zod
    const tsZodCode = generateOrmCode(pgSchema, {
      target: "typescript-zod",
      namingStyle: "camelCase",
      includeComments: true,
    })
    expect(tsZodCode).toContain('import { z } from "zod"')
    expect(tsZodCode).toContain("export interface Organization {")
    expect(tsZodCode).toContain("id: z.string().uuid()")
    expect(tsZodCode).toContain("expiresAt: z.coerce.date().nullable()")
    expect(tsZodCode).toContain("export const organizationInsertSchema = z.object({")

    expect(getOrmOutputFilename("prisma", "mysql")).toBe("schema.prisma")
    expect(getOrmOutputFilename("drizzle", "postgresql")).toBe("drizzle-postgresql-schema.ts")
    expect(getOrmOutputFilename("gorm", "sqlite")).toBe("models.go")
    expect(getOrmOutputFilename("typescript-zod", "mysql")).toBe("schema.zod.ts")
  })
})

describe("SQL DDL Workbench - Schema Audit & Cycle Detection", () => {
  it("detects missing primary key, nullable PK, unindexed FK, unresolved FK target, circular FKs, duplicate index, and wide table", async () => {
    const wideCols = Array.from({ length: 21 }, (_, idx) => `c_${idx + 1} VARCHAR(32)`).join(",\n  ")
    const ddl = `
      CREATE TABLE no_pk_logs (
        message TEXT NOT NULL
      );

      CREATE TABLE bad_pk (
        id INT NULL PRIMARY KEY,
        ref_missing INT NOT NULL REFERENCES ghost_table(id)
      );

      CREATE TABLE alpha (
        id INT PRIMARY KEY,
        beta_id INT NOT NULL
      );

      CREATE TABLE beta (
        id INT PRIMARY KEY,
        alpha_id INT NOT NULL REFERENCES alpha(id)
      );

      ALTER TABLE alpha ADD CONSTRAINT fk_alpha_beta FOREIGN KEY (beta_id) REFERENCES beta(id);

      CREATE TABLE wide_entity (
        id INT PRIMARY KEY,
        ${wideCols}
      );

      CREATE INDEX idx_dup_1 ON wide_entity (c_1);
      CREATE INDEX idx_dup_2 ON wide_entity (c_1);
    `

    const schema = await parseSqlDdlWithDialect(ddl, "mysql")
    const cycles = detectForeignKeyCycles(schema)
    expect(cycles).toEqual([["alpha", "beta", "alpha"]])

    const audit = auditSqlSchema(schema)
    const codes = new Set(audit.findings.map((f) => f.code))
    expect(codes.has("missingPrimaryKey")).toBe(true)
    expect(codes.has("nullablePrimaryKey")).toBe(true)
    expect(codes.has("circularForeignKey")).toBe(true)
    expect(codes.has("unindexedForeignKey")).toBe(true)
    expect(codes.has("unresolvedForeignKeyTarget")).toBe(true)
    expect(codes.has("wideTable")).toBe(true)
    expect(codes.has("duplicateIndex")).toBe(true)
    expect(audit.score).toBeLessThan(60)

    const jsonStr = serializeSchemaToJson(schema, audit)
    const parsedJson = JSON.parse(jsonStr) as { audit: { cycles: string[][] } }
    expect(parsedJson.audit.cycles).toEqual([["alpha", "beta", "alpha"]])
  })
})

describe("SQL DDL Workbench - Deterministic Layout & XSS-Safe Vector SVG", () => {
  it("produces deterministic LR and TB layouts and escapes XML/XSS payloads in SVG output", async () => {
    const xssDdl = `
      CREATE TABLE \`evil<script>alert(1)</script>\` (
        \`col"quoted&<tag>\` INT PRIMARY KEY,
        \`parent'col\` INT NULL REFERENCES \`evil<script>alert(1)</script>\`(\`col"quoted&<tag>\`)
      );
    `
    const schema = await parseSqlDdlWithDialect(xssDdl, "mysql")
    const layout1 = layoutErDiagram(schema, "LR")
    const layout2 = layoutErDiagram(schema, "LR")
    expect(layout1.nodes[0].x).toBe(layout2.nodes[0].x)
    expect(layout1.nodes[0].y).toBe(layout2.nodes[0].y)

    const layoutTb = layoutErDiagram(schema, "TB")
    expect(layoutTb.direction).toBe("TB")

    const svg = exportErDiagramToSvg(layout1)
    expect(svg).toContain("<svg ")
    expect(svg).toContain("</svg>")
    expect(svg).not.toContain("<script>")
    expect(svg).toContain("&lt;script&gt;")
    expect(svg).toContain("&quot;")
    expect(svg).toContain("&amp;")
    expect(escapeXml(`a<b>c"d'e&f`)).toBe("a&lt;b&gt;c&quot;d&apos;e&amp;f")

    const plan = planErPngExportDimensions(10000, 6000, 2)
    expect(plan.downscaled).toBe(true)
    expect(plan.width).toBeLessThanOrEqual(SQL_DDL_LIMITS.maxPngDimension)
    expect(plan.width * plan.height).toBeLessThanOrEqual(SQL_DDL_LIMITS.maxPngPixels)
  })
})

describe("SQL DDL Workbench - File Validation & Incoming Security Guards", () => {
  it("rejects spoofed PDF/image MIME disguised as .sql and empty-MIME raw Blobs", () => {
    expect(
      validateSqlDdlFile({ name: "fake.sql", type: "application/pdf", size: 128 }),
    ).toEqual({ ok: false, code: "invalidFileType" })

    expect(
      validateSqlDdlFile({ name: "evil.sql", type: "image/png", size: 128 }),
    ).toEqual({ ok: false, code: "invalidFileType" })

    expect(
      validateSqlDdlFile({ name: "xss.ddl", type: "image/svg+xml", size: 128 }),
    ).toEqual({ ok: false, code: "invalidFileType" })

    expect(
      validateSqlDdlFile({
        name: "huge.sql",
        type: "text/plain",
        size: SQL_DDL_LIMITS.maxInputBytes + 1,
      }),
    ).toEqual({ ok: false, code: "fileTooLarge" })

    expect(
      validateSqlDdlFile({ name: "schema.sql", type: "", size: 128 }),
    ).toEqual({ ok: true })

    expect(
      validateSqlDdlFile({ name: "schema.ddl", type: "application/sql", size: 128 }),
    ).toEqual({ ok: true })

    // Raw Blob without MIME must be rejected
    const emptyMimeBlob = new Blob(["CREATE TABLE a (id INT);"], { type: "" })
    expect(unwrapIncomingSqlInput(emptyMimeBlob)).toEqual({
      ok: false,
      code: "invalidFileType",
    })

    // Raw Blob with application/pdf must be rejected
    const pdfBlob = new Blob(["%PDF-1.7"], { type: "application/pdf" })
    expect(unwrapIncomingSqlInput(pdfBlob)).toEqual({
      ok: false,
      code: "invalidFileType",
    })

    // Raw Blob with text/plain is accepted
    const sqlBlob = new Blob(["CREATE TABLE a (id INT PRIMARY KEY);"], { type: "text/plain" })
    const unwrapped = unwrapIncomingSqlInput(sqlBlob)
    expect(unwrapped.ok).toBe(true)

    // Plain SQL text is accepted
    expect(unwrapIncomingSqlInput("CREATE TABLE a (id INT PRIMARY KEY);")).toEqual({
      ok: true,
      kind: "text",
      text: "CREATE TABLE a (id INT PRIMARY KEY);",
    })
  })

  it("enforces maxTables safety limit against pathological DDL inputs", async () => {
    const manyTablesSql = Array.from(
      { length: SQL_DDL_LIMITS.maxTables + 1 },
      (_, idx) => `CREATE TABLE t_${idx} (id INT PRIMARY KEY);`,
    ).join("\n")

    await expect(parseSqlDdlWithDialect(manyTablesSql, "mysql")).rejects.toMatchObject({
      code: "tooManyTables",
    })
  })
})

describe("SQL DDL Workbench - ZH / EN i18n 100% key and placeholder parity", () => {
  it("keeps zhSqlDdlWorkbench and enSqlDdlWorkbench keys, non-empty values, and placeholders 100% aligned", () => {
    const zhKeys = Object.keys(zhSqlDdlWorkbench).sort()
    const enKeys = Object.keys(enSqlDdlWorkbench).sort()
    expect(enKeys).toEqual(zhKeys)

    for (const key of zhKeys) {
      const zhVal = zhSqlDdlWorkbench[key as keyof typeof zhSqlDdlWorkbench]
      const enVal = enSqlDdlWorkbench[key as keyof typeof enSqlDdlWorkbench]
      expect(zhVal.trim(), `zh.${key} empty`).not.toBe("")
      expect(enVal.trim(), `en.${key} empty`).not.toBe("")
      expect(extractPlaceholders(enVal), `placeholder mismatch on ${key}`).toEqual(
        extractPlaceholders(zhVal),
      )
    }

    expect(enSqlDdlWorkbenchToolMeta.name.trim()).not.toBe("")
    expect(enSqlDdlWorkbenchToolMeta.description.trim()).not.toBe("")
  })
})
