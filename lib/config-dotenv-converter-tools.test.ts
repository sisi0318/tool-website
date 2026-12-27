import { describe, expect, it } from "vitest"
import yaml from "js-yaml"

import {
  CONFIG_CONVERTER_LIMITS,
  CONFIG_SAMPLES,
  convertConfig,
  decodeUtf8Base64,
  detectConfigFormat,
  detectIncomingTargetTab,
  diffEnvDocuments,
  encodeUtf8Base64,
  ENV_DIFF_SAMPLE_BASE,
  ENV_DIFF_SAMPLE_TARGET,
  ENV_SAMPLE_SOURCE,
  generateK8sManifest,
  isValidDns1123Subdomain,
  K8S_SAMPLE_INPUT,
  parseEnvDocument,
  parseIni,
  parseProperties,
  redactConnectionStringSecrets,
  redactEnvDocument,
  sanitizeDns1123Subdomain,
  stringifyProperties,
} from "@/lib/config-dotenv-converter-tools"
import { en } from "@/lib/translations/en"
import { zhConfigDotenvConverter } from "@/lib/translations/zh-namespaces/configDotenvConverter"

describe("5-way config converter", () => {
  it("auto-detects all 5 formats from content and filename", () => {
    expect(detectConfigFormat(CONFIG_SAMPLES["cargo-toml"].content)).toBe("toml")
    expect(detectConfigFormat(CONFIG_SAMPLES["spring-properties"].content)).toBe("properties")
    expect(detectConfigFormat(CONFIG_SAMPLES["service-yaml"].content)).toBe("yaml")
    expect(detectConfigFormat(CONFIG_SAMPLES["app-ini"].content)).toBe("ini")
    expect(detectConfigFormat('{"server":{"port":8080}}')).toBe("json")

    expect(detectConfigFormat("a = 1", "settings.toml")).toBe("toml")
    expect(detectConfigFormat("a = 1", "application.properties")).toBe("properties")
    expect(detectConfigFormat("a = 1", "app.ini")).toBe("ini")
    expect(detectConfigFormat("a: 1", "config.yml")).toBe("yaml")
  })

  it("routes .env vs non-env incoming inputs accurately", () => {
    expect(detectIncomingTargetTab("PORT=3000\nAPI_KEY=secret", ".env.production")).toBe("env")
    expect(detectIncomingTargetTab("export NODE_ENV=production\nDATABASE_URL=postgres://u:p@h/db")).toBe("env")
    expect(detectIncomingTargetTab(CONFIG_SAMPLES["cargo-toml"].content, "Cargo.toml")).toBe("converter")
    expect(detectIncomingTargetTab(CONFIG_SAMPLES["spring-properties"].content)).toBe("converter")
    expect(detectIncomingTargetTab('{"PORT":"3000"}')).toBe("converter")
  })

  it("round-trips TOML -> JSON -> YAML -> TOML preserving values", () => {
    const toJson = convertConfig(CONFIG_SAMPLES["cargo-toml"].content, {
      sourceFormat: "toml",
      targetFormat: "json",
    })
    expect(toJson.ok).toBe(true)
    if (!toJson.ok) return
    const parsedJson = JSON.parse(toJson.output)
    expect(parsedJson.package.name).toBe("atlas-order-service")
    expect(parsedJson.bin).toHaveLength(2)
    expect(parsedJson.profile.release.lto).toBe(true)

    const toYaml = convertConfig(toJson.output, {
      sourceFormat: "json",
      targetFormat: "yaml",
    })
    expect(toYaml.ok).toBe(true)
    if (!toYaml.ok) return

    const backToToml = convertConfig(toYaml.output, {
      sourceFormat: "yaml",
      targetFormat: "toml",
    })
    expect(backToToml.ok).toBe(true)
    if (!backToToml.ok) return
    expect(backToToml.output).toContain('name = "atlas-order-service"')
    expect(backToToml.output).toContain("lto = true")
  })

  it("deeply parses Java Spring .properties with separators, continuations, Unicode surrogate pairs and dotted arrays", () => {
    const res = convertConfig(CONFIG_SAMPLES["spring-properties"].content, {
      sourceFormat: "properties",
      targetFormat: "json",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const parsed = JSON.parse(res.output)
    expect(parsed.spring.application.name).toBe("order-center")
    expect(parsed.app.display.title).toBe("订单中心服务 🚀")
    expect(parsed.app.display.welcome).toBe("欢迎使用配置工作台")
    expect(parsed.server.port).toBe(8080)
    expect(parsed.spring.datasource.url).toBe(
      "jdbc:postgresql://db.internal:5432/orders?sslmode=require&connectTimeout=5000",
    )
    expect(parsed.spring.datasource.hikari["maximum-pool-size"]).toBe(20)
    expect(parsed.spring.jpa["show-sql"]).toBe(false)
    expect(parsed.app.servers).toEqual([
      { host: "10.0.1.11", port: 9001 },
      { host: "10.0.1.12", port: 9002 },
    ])
    expect(parsed.app.features).toEqual(["idempotency", "rate-limit"])

    // Also test whitespace separator & even trailing backslashes
    const extra = parseProperties("key.space   hello world\npath.win=C:\\\\Users\\\\\nnext.key=ok")
    expect(extra.value).toEqual({
      key: { space: "hello world" },
      path: { win: "C:\\Users\\" },
      next: { key: "ok" },
    })
  })

  it("exports Java .properties in ASCII-safe \\uXXXX mode and round-trips Chinese & Emoji", () => {
    const data = {
      app: {
        title: "订单中心 🚀",
        servers: [{ host: "10.0.0.1" }],
      },
    }
    const { output } = stringifyProperties(data, { asciiSafe: true })
    expect(output).toContain("app.title=\\u8BA2\\u5355\\u4E2D\\u5FC3 \\uD83D\\uDE80")
    expect(output).toContain("app.servers[0].host=10.0.0.1")

    const reparsed = parseProperties(output)
    expect(reparsed.value).toEqual(data)
  })

  it("handles INI parsing and serialization including quotes, comments, sections and arrays", () => {
    const parsed = parseIni(CONFIG_SAMPLES["app-ini"].content)
    expect(parsed.value.app_name).toBe("Atlas Worker")
    expect((parsed.value.server as Record<string, unknown>).port).toBe(8080)
    expect((parsed.value.database as Record<string, unknown>).pool_name).toBe("primary #1")
    expect((parsed.value.logging as Record<string, unknown>).tags).toEqual(["api", "worker"])

    const toIni = convertConfig(JSON.stringify(parsed.value), {
      sourceFormat: "json",
      targetFormat: "ini",
    })
    expect(toIni.ok).toBe(true)
    if (!toIni.ok) return
    expect(toIni.output).toContain("[database]")
    expect(toIni.output).toContain('pool_name = "primary #1"')
    expect(toIni.output).toContain("tags[] = api")
    expect(toIni.warnings.some((w) => w.code === "iniArrayFlattened")).toBe(true)
  })

  it("emits structured warnings for lossy conversions (TOML nulls, root arrays, nested INI arrays)", () => {
    const yamlWithNull = convertConfig(CONFIG_SAMPLES["service-yaml"].content, {
      sourceFormat: "yaml",
      targetFormat: "toml",
    })
    expect(yamlWithNull.ok).toBe(true)
    if (!yamlWithNull.ok) return
    expect(yamlWithNull.warnings.some((w) => w.code === "tomlNullSkipped" && w.path === "database.replicaHost")).toBe(
      true,
    )

    const rootArrayToToml = convertConfig('[{"id":1},{"id":2}]', {
      sourceFormat: "json",
      targetFormat: "toml",
    })
    expect(rootArrayToToml.ok).toBe(true)
    if (!rootArrayToToml.ok) return
    expect(rootArrayToToml.warnings.some((w) => w.code === "tomlRootWrapped")).toBe(true)

    const rootArrayToProps = convertConfig('["a","b"]', {
      sourceFormat: "json",
      targetFormat: "properties",
    })
    expect(rootArrayToProps.ok).toBe(true)
    if (!rootArrayToProps.ok) return
    expect(rootArrayToProps.warnings.some((w) => w.code === "lossyRootArray")).toBe(true)
    expect(rootArrayToProps.output).toContain("items[0]=a")

    const nestedArrayToIni = convertConfig('{"upstreams":[{"name":"auth"},{"name":"billing"}]}', {
      sourceFormat: "json",
      targetFormat: "ini",
    })
    expect(nestedArrayToIni.ok).toBe(true)
    if (!nestedArrayToIni.ok) return
    expect(nestedArrayToIni.warnings.some((w) => w.code === "lossyNestedArray")).toBe(true)
    expect(nestedArrayToIni.output).toContain("[upstreams.0]")
  })
})

describe("Security & safety guards", () => {
  it("blocks __proto__, constructor, and prototype pollution across all 5 formats", () => {
    const propRes = convertConfig(
      "__proto__.polluted=yes\nconstructor.prototype.evil=1\nprototype.bad=2\nsafe.ok=true",
      { sourceFormat: "properties", targetFormat: "json" },
    )
    expect(propRes.ok).toBe(true)
    if (propRes.ok) {
      expect(propRes.warnings.filter((w) => w.code === "unsafeKeySkipped").length).toBe(3)
      expect(JSON.parse(propRes.output)).toEqual({ safe: { ok: true } })
    }

    const iniRes = convertConfig("[__proto__]\npolluted = yes\n[safe]\nconstructor = bad\nok = 1", {
      sourceFormat: "ini",
      targetFormat: "json",
    })
    expect(iniRes.ok).toBe(true)
    if (iniRes.ok) {
      expect(iniRes.warnings.filter((w) => w.code === "unsafeKeySkipped").length).toBe(2)
      expect(JSON.parse(iniRes.output)).toEqual({ safe: { ok: 1 } })
    }

    const jsonRes = convertConfig('{"__proto__":{"polluted":true},"constructor":{"x":1},"ok":42}', {
      sourceFormat: "json",
      targetFormat: "yaml",
    })
    expect(jsonRes.ok).toBe(true)
    if (jsonRes.ok) {
      expect(jsonRes.warnings.filter((w) => w.code === "unsafeKeySkipped").length).toBe(2)
      expect(jsonRes.output).toBe("ok: 42")
    }

    const tomlRes = convertConfig('[__proto__]\npolluted = true\n[app]\nname = "ok"', {
      sourceFormat: "toml",
      targetFormat: "json",
    })
    expect(tomlRes.ok).toBe(true)
    if (tomlRes.ok) {
      expect(tomlRes.warnings.some((w) => w.code === "unsafeKeySkipped")).toBe(true)
      expect(JSON.parse(tomlRes.output)).toEqual({ app: { name: "ok" } })
    }

    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(({} as Record<string, unknown>).evil).toBeUndefined()
  })

  it("blocks dangerous YAML tags via JSON_SCHEMA and stops YAML alias bombs", () => {
    const jsTag = convertConfig("fn: !!js/function 'function(){ return 1 }'", {
      sourceFormat: "yaml",
      targetFormat: "json",
    })
    expect(jsTag.ok).toBe(false)
    if (!jsTag.ok) {
      expect(jsTag.code).toBe("invalidYaml")
    }

    // Classic Billion Laughs exponential alias expansion bomb
    const bomb = [
      'a: &a ["lol","lol","lol","lol","lol","lol","lol","lol","lol"]',
      "b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]",
      "c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]",
      "d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]",
      "e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]",
      "f: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e]",
    ].join("\n")
    const bombRes = convertConfig(bomb, {
      sourceFormat: "yaml",
      targetFormat: "json",
    })
    expect(bombRes.ok).toBe(false)
    if (!bombRes.ok) {
      expect(bombRes.code).toBe("expansionTooLarge")
    }

    // Sparse array DoS guard in .properties
    const sparse = parseProperties("servers[999999].host=evil\nservers[0].host=ok")
    expect(sparse.warnings.some((w) => w.code === "arrayIndexOutOfBounds")).toBe(true)
    expect(sparse.value).toEqual({ servers: [{ host: "ok" }] })
  })

  it("enforces the 2 MB input size limit and nesting depth limit", () => {
    const huge = "a=".repeat(CONFIG_CONVERTER_LIMITS.maxInputBytes / 2 + 10)
    const convRes = convertConfig(huge, { sourceFormat: "properties", targetFormat: "json" })
    expect(convRes.ok).toBe(false)
    if (!convRes.ok) expect(convRes.code).toBe("inputTooLarge")

    const envRes = redactEnvDocument(huge, { mode: "smart" })
    expect(envRes.ok).toBe(false)

    const k8sRes = generateK8sManifest(huge, {
      mode: "configmap",
      secretEncoding: "base64",
      name: "app",
    })
    expect(k8sRes.ok).toBe(false)

    const deepKey = `${Array.from({ length: 70 }, (_, i) => `k${i}`).join(".")}=1`
    const deepRes = convertConfig(deepKey, { sourceFormat: "properties", targetFormat: "json" })
    expect(deepRes.ok).toBe(false)
    if (!deepRes.ok) expect(deepRes.code).toBe("maxDepthExceeded")
  })
})

describe(".env comment-preserving redaction, audit and dual-env diff", () => {
  it("preserves comments, blank lines, export prefix, quotes and surgically redacts DB passwords in smart mode", () => {
    const res = redactEnvDocument(ENV_SAMPLE_SOURCE, { mode: "smart" })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    // Comments, blank lines & export prefix preserved
    expect(res.output).toContain("# === Runtime Settings ===")
    expect(res.output).toContain("# === Database & Cache ===")
    expect(res.output).toContain('export JWT_SECRET="<REDACTED>"')
    expect(res.output).toContain('SENTRY_DSN="https://<REDACTED>@o123456.ingest.sentry.io/789012" # error reporting')

    // Non-sensitive defaults preserved
    expect(res.output).toContain("NODE_ENV=production")
    expect(res.output).toContain("PORT=3000")
    expect(res.output).toContain("LOG_LEVEL=info")
    expect(res.output).toContain("NEXT_PUBLIC_API_URL=https://api.example.com/v1")
    expect(res.output).toContain("AWS_REGION=ap-northeast-1")

    // Database & Redis connection string password segments surgically redacted
    expect(res.output).toContain(
      "DATABASE_URL=postgres://atlas_admin:<REDACTED>@db.prod.internal:5432/atlas?sslmode=require",
    )
    expect(res.output).toContain("REDIS_URL=redis://:<REDACTED>@cache.prod.internal:6379/0")

    // Leaked secrets completely redacted (including multiline private key)
    expect(res.output).toContain("OPENAI_API_KEY=<REDACTED>")
    expect(res.output).toContain("GITHUB_TOKEN=<REDACTED>")
    expect(res.output).toContain("AWS_ACCESS_KEY_ID=<REDACTED>")
    expect(res.output).toContain('APP_SIGNING_PRIVATE_KEY="<REDACTED>"')
    expect(res.output).not.toContain("S3cr3tP@ss99")
    expect(res.output).not.toContain("sk-proj-")
    expect(res.output).not.toContain("ghp_12345")
    expect(res.output).not.toContain("MIIEvQIBADAN")

    // Audit catches duplicate key, unquoted space, and leaked secrets
    expect(res.findings.some((f) => f.code === "duplicateKey" && f.key === "PORT")).toBe(true)
    expect(res.findings.some((f) => f.code === "unquotedSpace" && f.key === "UNQUOTED_LABEL")).toBe(true)
    expect(res.findings.some((f) => f.code === "leakedSecret" && f.key === "OPENAI_API_KEY")).toBe(true)
    expect(res.findings.some((f) => f.code === "leakedSecret" && f.key === "GITHUB_TOKEN")).toBe(true)
    expect(res.findings.some((f) => f.code === "leakedSecret" && f.key === "AWS_ACCESS_KEY_ID")).toBe(true)
    expect(res.findings.some((f) => f.code === "leakedSecret" && f.key === "APP_SIGNING_PRIVATE_KEY")).toBe(true)
  })

  it("supports clear and typed redaction modes and handles empty values with inline comments", () => {
    const sample = [
      "# Header",
      "PORT=3000",
      "DEBUG=true",
      "API_URL=https://api.example.com",
      "CONTACT=ops@example.com",
      "EMPTY_VAR= # fill later",
    ].join("\n")

    const parsed = parseEnvDocument(sample)
    expect(parsed.findings).toHaveLength(0)
    expect(parsed.entries.find((e) => e.key === "EMPTY_VAR")?.value).toBe("")

    const cleared = redactEnvDocument(sample, { mode: "clear" })
    expect(cleared.ok).toBe(true)
    if (cleared.ok) {
      expect(cleared.output).toContain("# Header")
      expect(cleared.output).toContain("PORT=")
      expect(cleared.output).not.toContain("3000")
      expect(cleared.output).toContain("EMPTY_VAR= # fill later")
    }

    const typed = redactEnvDocument(sample, { mode: "typed" })
    expect(typed.ok).toBe(true)
    if (typed.ok) {
      expect(typed.output).toContain("PORT=<number>")
      expect(typed.output).toContain("DEBUG=<boolean>")
      expect(typed.output).toContain("API_URL=<url>")
      expect(typed.output).toContain("CONTACT=<email>")
    }

    const kvDsn = redactConnectionStringSecrets("Server=db.local;User Id=sa;Password=MyPass!99;Encrypt=true")
    expect(kvDsn.changed).toBe(true)
    expect(kvDsn.redacted).toBe("Server=db.local;User Id=sa;Password=<REDACTED>;Encrypt=true")
  })

  it("preserves double-quoted escapes and unclosed quotes verbatim in smart mode and escapes missingPatch safely", () => {
    const raw = [
      'APP_GREETING="Hello \\"World\\"\\nWelcome"',
      'WIN_PATH="C:\\\\Program Files\\\\App"',
      'JWT_SECRET="top-secret"',
      'BROKEN_QUOTE="unclosed',
    ].join("\n")

    const redacted = redactEnvDocument(raw, { mode: "smart" })
    expect(redacted.ok).toBe(true)
    if (!redacted.ok) return
    expect(redacted.output).toContain('APP_GREETING="Hello \\"World\\"\\nWelcome"')
    expect(redacted.output).toContain('WIN_PATH="C:\\\\Program Files\\\\App"')
    expect(redacted.output).toContain('BROKEN_QUOTE="unclosed')
    expect(redacted.output).not.toContain('BROKEN_QUOTE="unclosed"')
    expect(redacted.output).toContain('JWT_SECRET="<REDACTED>"')

    const diff = diffEnvDocuments(
      'APP_GREETING="Hello \\"World\\"\\nWelcome"\nWIN_PATH="C:\\\\Program Files\\\\App"',
      "NODE_ENV=production",
    )
    expect(diff.ok).toBe(true)
    if (!diff.ok) return
    expect(diff.missingPatch).toContain('APP_GREETING="Hello \\"World\\"\\nWelcome"')
    expect(diff.missingPatch).toContain('WIN_PATH="C:\\\\Program Files\\\\App"')
    // Reparsing the generated missingPatch yields exact original values
    const reparsed = parseEnvDocument(diff.missingPatch)
    expect(reparsed.entries.find((e) => e.key === "APP_GREETING")?.value).toBe('Hello "World"\nWelcome')
    expect(reparsed.entries.find((e) => e.key === "WIN_PATH")?.value).toBe("C:\\Program Files\\App")
  })

  it("diffs two .env files classifying missing, extra, empty, changed and unchanged keys", () => {
    const diff = diffEnvDocuments(ENV_DIFF_SAMPLE_BASE, ENV_DIFF_SAMPLE_TARGET)
    expect(diff.ok).toBe(true)
    if (!diff.ok) return

    expect(diff.counts.missing).toBe(2) // STRIPE_WEBHOOK_SECRET, SENTRY_DSN
    expect(diff.counts.extra).toBe(1) // FEATURE_CANARY_ENABLED
    expect(diff.counts.empty).toBe(1) // JWT_SECRET
    expect(diff.counts.changed).toBe(4) // NODE_ENV, LOG_LEVEL, DATABASE_URL, REDIS_URL
    expect(diff.counts.unchanged).toBe(1) // PORT

    const missingKeys = diff.items.filter((i) => i.status === "missing").map((i) => i.key)
    expect(missingKeys).toEqual(["STRIPE_WEBHOOK_SECRET", "SENTRY_DSN"])
    expect(diff.missingPatch).toContain("STRIPE_WEBHOOK_SECRET=")
    expect(diff.missingPatch).toContain("SENTRY_DSN=")

    const changedDb = diff.items.find((i) => i.key === "DATABASE_URL")
    expect(changedDb?.targetMasked).toContain("••••••")
    expect(changedDb?.targetMasked).not.toContain("RealProdPass123")
  })
})

describe("Kubernetes ConfigMap & Secret manifest generator", () => {
  it("auto-splits ConfigMap and Base64 UTF-8 Secret with valid multi-document YAML", () => {
    const res = generateK8sManifest(K8S_SAMPLE_INPUT, {
      mode: "auto-split",
      secretEncoding: "base64",
      name: "order-service",
      namespace: "production",
      labelsText: "app=order-service, tier=backend",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.configMapKeys).toEqual(["APP_ENV", "SERVER_PORT", "LOG_LEVEL", "APP_TITLE"])
    expect(res.secretKeys).toEqual(["DATABASE_URL", "JWT_SIGNING_SECRET", "STRIPE_API_KEY"])
    expect(res.yaml).toContain("\n---\n")

    const docs = yaml.loadAll(res.yaml, undefined, { schema: yaml.JSON_SCHEMA }) as Array<
      Record<string, unknown>
    >
    expect(docs).toHaveLength(2)

    const cm = docs[0]
    expect(cm.kind).toBe("ConfigMap")
    expect((cm.metadata as Record<string, unknown>).name).toBe("order-service-config")
    expect((cm.metadata as Record<string, unknown>).namespace).toBe("production")
    expect((cm.metadata as Record<string, unknown>).labels).toEqual({
      app: "order-service",
      tier: "backend",
    })
    // All ConfigMap data values are strictly strings
    const cmData = cm.data as Record<string, unknown>
    expect(typeof cmData.SERVER_PORT).toBe("string")
    expect(cmData.SERVER_PORT).toBe("8080")
    expect(cmData.APP_TITLE).toBe("订单中心服务")

    const secret = docs[1]
    expect(secret.kind).toBe("Secret")
    expect(secret.type).toBe("Opaque")
    const secData = secret.data as Record<string, string>
    expect(decodeUtf8Base64(secData.JWT_SIGNING_SECRET)).toBe("prod-jwt-secret-key-do-not-commit")
  })

  it("encodes Chinese & Emoji safely in Secret Base64 and supports stringData mode", () => {
    const encoded = encodeUtf8Base64("密钥测试 🚀")
    expect(decodeUtf8Base64(encoded)).toBe("密钥测试 🚀")

    const secretB64 = generateK8sManifest("API_SECRET=中文密钥🚀", {
      mode: "secret",
      secretEncoding: "base64",
      name: "my-secret",
    })
    expect(secretB64.ok).toBe(true)
    if (secretB64.ok) {
      const doc = yaml.load(secretB64.yaml, { schema: yaml.JSON_SCHEMA }) as {
        data: Record<string, string>
      }
      expect(decodeUtf8Base64(doc.data.API_SECRET)).toBe("中文密钥🚀")
    }

    const secretPlain = generateK8sManifest('{"jwt":{"secret":"abc123"}}', {
      inputFormat: "json",
      mode: "secret",
      secretEncoding: "stringData",
      keyStyle: "upper-snake",
      name: "My_Invalid_Name!!",
      namespace: "Prod_NS",
    })
    expect(secretPlain.ok).toBe(true)
    if (secretPlain.ok) {
      expect(secretPlain.effectiveName).toBe("my-invalid-name")
      expect(secretPlain.effectiveNamespace).toBe("prod-ns")
      expect(secretPlain.warnings.some((w) => w.code === "k8sNameSanitized")).toBe(true)
      expect(secretPlain.warnings.some((w) => w.code === "k8sNamespaceSanitized")).toBe(true)
      expect(secretPlain.yaml).toContain("stringData:")
      expect(secretPlain.yaml).toContain("JWT_SECRET: abc123")
    }
  })

  it("validates and sanitizes RFC 1123 DNS subdomains", () => {
    expect(isValidDns1123Subdomain("order-service")).toBe(true)
    expect(isValidDns1123Subdomain("api.v2.order-service")).toBe(true)
    expect(isValidDns1123Subdomain("Order_Service")).toBe(false)
    expect(isValidDns1123Subdomain("-bad-start")).toBe(false)
    expect(sanitizeDns1123Subdomain("Order_Service!!")).toBe("order-service")
    expect(sanitizeDns1123Subdomain("___")).toBe("app-config")
  })
})

describe("bilingual translation key parity", () => {
  it("matches every key between zhConfigDotenvConverter and en.configDotenvConverter", () => {
    const zhKeys = Object.keys(zhConfigDotenvConverter).sort()
    const enKeys = Object.keys(en.configDotenvConverter).sort()
    expect(zhKeys).toEqual(enKeys)
  })
})
