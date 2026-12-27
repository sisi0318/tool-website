import { describe, expect, it } from "vitest"

import {
  convertCurlCommand,
  CURL_CONVERTER_LIMITS,
  CURL_PRESETS,
  detectShellSyntax,
  parseCurl,
  tokenizeBash,
  tokenizeCmd,
  type TargetLanguage,
} from "./curl-converter-tools"

const ALL_12_LANGUAGES: TargetLanguage[] = [
  "javascript-fetch",
  "typescript-fetch",
  "javascript-axios",
  "python-requests",
  "python-httpx",
  "go-http",
  "rust-reqwest",
  "java-httpclient",
  "csharp-httpclient",
  "php-curl",
  "ruby-net-http",
  "http-raw",
]

describe("Shell detection and lexers (Bash + Windows CMD)", () => {
  it("tokenizes POSIX Bash single quotes, double quotes, adjacent literals, escapes, and line continuations", () => {
    const cmd = `# Copy as cURL (bash)
curl 'https://api.example.com/'\\
"v1/items" \\
  -H 'X-Quote: a'\\''b' \\
  -H "X-Escaped: \\"hi\\" \\\\ \\$100"`
    const lexed = tokenizeBash(cmd)
    expect(lexed.ok).toBe(true)
    if (!lexed.ok) return
    expect(lexed.tokens).toEqual([
      "curl",
      "https://api.example.com/v1/items",
      "-H",
      "X-Quote: a'b",
      "-H",
      'X-Escaped: "hi" \\ $100',
    ])
  })

  it("decodes Bash ANSI-C $'...' escapes (control, hex, unicode, octal)", () => {
    const cmd = `curl https://api.example.com -d $'line1\\nline2\\t\\'q\\"\\\\\\x41\\u4e2d\\U0001F600\\102'`
    const lexed = tokenizeBash(cmd)
    expect(lexed.ok).toBe(true)
    if (!lexed.ok) return
    expect(lexed.tokens[3]).toBe("line1\nline2\t'q\"\\A中😀B")
  })

  it("detects and tokenizes Chrome DevTools Windows CMD cURL commands with ^ escapes and line continuations", () => {
    const cmd = CURL_PRESETS["windows-cmd"].command
    expect(detectShellSyntax(cmd)).toBe("cmd")

    const lexed = tokenizeCmd(cmd)
    expect(lexed.ok).toBe(true)
    if (!lexed.ok) return
    expect(lexed.tokens).toEqual([
      "curl",
      "https://api.example.com/v1/webhooks?env=staging&retry=true",
      "-H",
      "accept: application/json",
      "-H",
      "content-type: application/json",
      "-H",
      "x-webhook-secret: whsec_live_778899",
      "--data-raw",
      '{"event":"invoice.paid","amount":4200,"paid":true}',
    ])
  })

  it("preserves Windows file path backslashes in standard CMD double-quoted args", () => {
    const cmd = `curl.exe -X POST "https://upload.example.com" ^\r\n  -F "file=@C:\\Users\\alice\\avatar.png" ^\r\n  -H "X-Note: a^^b"`
    expect(detectShellSyntax(cmd)).toBe("cmd")
    const parsed = parseCurl(cmd)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.shell).toBe("cmd")
    expect(parsed.request.multipartFields[0]).toMatchObject({
      name: "file",
      isFile: true,
      filePath: "C:\\Users\\alice\\avatar.png",
      filename: "avatar.png",
    })
  })

  it("reports unclosed quotes with location in Bash and CMD", () => {
    const bashUnclosed = parseCurl("curl https://example.com\n  -H 'Accept: */*")
    expect(bashUnclosed.ok).toBe(false)
    if (!bashUnclosed.ok) {
      expect(bashUnclosed.error.code).toBe("unclosedQuote")
      expect(bashUnclosed.error.location?.line).toBe(2)
    }

    const ansiUnclosed = parseCurl("curl https://example.com -d $'unterminated")
    expect(ansiUnclosed.ok).toBe(false)
    if (!ansiUnclosed.ok) {
      expect(ansiUnclosed.error.code).toBe("unclosedQuote")
    }

    const cmdUnclosed = parseCurl('curl ^"https://example.com', "cmd")
    expect(cmdUnclosed.ok).toBe(false)
    if (!cmdUnclosed.ok) {
      expect(cmdUnclosed.error.code).toBe("unclosedQuote")
    }
  })
})

describe("cURL argument parser", () => {
  it("joins multiple -d flags with & and infers POST method", () => {
    const parsed = parseCurl(
      `curl https://api.example.com/form -d 'a=1' --data-ascii 'b=2' --data-urlencode 'msg=hello world&more'`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.method).toBe("POST")
    expect(parsed.request.methodExplicit).toBe(false)
    expect(parsed.request.bodyKind).toBe("urlencoded")
    expect(parsed.request.rawBody).toBe("a=1&b=2&msg=hello%20world%26more")
    expect(parsed.request.urlEncodedParams).toEqual([
      { key: "a", value: "1" },
      { key: "b", value: "2" },
      { key: "msg", value: "hello world&more" },
    ])
  })

  it("supports --json by setting Content-Type and Accept automatically without clobbering explicit headers", () => {
    const parsed = parseCurl(
      `curl https://api.example.com/users --json '{"name":"Ada","active":true}'`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.method).toBe("POST")
    expect(parsed.request.bodyKind).toBe("json")
    expect(parsed.request.parsedJson).toEqual({ name: "Ada", active: true })
    expect(parsed.request.headers).toContainEqual({
      name: "Content-Type",
      value: "application/json",
    })
    expect(parsed.request.headers).toContainEqual({
      name: "Accept",
      value: "application/json",
    })

    const explicitAccept = parseCurl(
      `curl https://api.example.com/users -H 'Accept: application/vnd.api+json' --json '{"ok":1}'`,
    )
    expect(explicitAccept.ok).toBe(true)
    if (!explicitAccept.ok) return
    expect(
      explicitAccept.request.headers.filter((h) => h.name.toLowerCase() === "accept"),
    ).toEqual([{ name: "Accept", value: "application/vnd.api+json" }])
  })

  it("handles -G / --get by merging -d and --data-urlencode into URL query params while keeping GET", () => {
    const parsed = parseCurl(
      `curl -G 'https://search.example.com/items?page=1' -d 'sort=desc' --data-urlencode 'q=a & b'`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.method).toBe("GET")
    expect(parsed.request.bodyKind).toBe("none")
    expect(parsed.request.queryParams).toEqual([
      { key: "page", value: "1" },
      { key: "sort", value: "desc" },
      { key: "q", value: "a & b" },
    ])
    expect(parsed.request.url).toContain("page=1")
    expect(parsed.request.url).toContain("sort=desc")
    expect(parsed.request.url).toContain("q=a+%26+b")
  })

  it("distinguishes -H 'Name:' (removed default) vs -H 'Name;' (empty value) and parses -b, -u, -A, -e, -I", () => {
    const parsed = parseCurl(
      `curl -I -sSLk --compressed -m 12 --connect-timeout 3 -x http://127.0.0.1:8080 \\
        -u 'admin:p@ss:word' \\
        -b 'sid=123; pref=zh' \\
        -A 'CustomUA/1.0' \\
        -e 'https://ref.example.com/;auto' \\
        -H 'Expect:' \\
        -H 'X-Empty;' \\
        -H 'Cookie: extra=yes' \\
        api.example.com/status`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const req = parsed.request
    expect(req.method).toBe("HEAD")
    expect(req.url).toBe("http://api.example.com/status")
    expect(req.followRedirects).toBe(true)
    expect(req.insecure).toBe(true)
    expect(req.compressed).toBe(true)
    expect(req.maxTimeSeconds).toBe(12)
    expect(req.connectTimeoutSeconds).toBe(3)
    expect(req.proxy).toBe("http://127.0.0.1:8080")
    expect(req.auth).toEqual({ username: "admin", password: "p@ss:word" })
    expect(req.cookies).toEqual([
      { name: "sid", value: "123" },
      { name: "pref", value: "zh" },
      { name: "extra", value: "yes" },
    ])
    expect(req.headers).toContainEqual({ name: "User-Agent", value: "CustomUA/1.0" })
    expect(req.headers).toContainEqual({ name: "Referer", value: "https://ref.example.com/" })
    expect(req.headers).toContainEqual({ name: "X-Empty", value: "", emptyValue: true })
    expect(req.removedHeaders).toContain("Expect")
    expect(req.warnings.some((w) => w.code === "inferredHttpScheme")).toBe(true)
    expect(req.warnings.some((w) => w.code === "removedDefaultHeader")).toBe(true)
  })

  it("parses -F / --form file uploads with MIME/filename and --form-string literal text", () => {
    const parsed = parseCurl(
      `curl https://upload.example.com \\
        -F 'doc=@/tmp/report.pdf;type=application/pdf;filename="q4-report.pdf"' \\
        --form-string 'literal=@not-a-file;type=ignored' \\
        -F 'meta={"v":1};type=application/json'`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.method).toBe("POST")
    expect(parsed.request.bodyKind).toBe("multipart")
    expect(parsed.request.multipartFields).toEqual([
      {
        name: "doc",
        value: "/tmp/report.pdf",
        isFile: true,
        filePath: "/tmp/report.pdf",
        contentType: "application/pdf",
        filename: "q4-report.pdf",
      },
      {
        name: "literal",
        value: "@not-a-file;type=ignored",
        isFile: false,
      },
      {
        name: "meta",
        value: '{"v":1}',
        isFile: false,
        contentType: "application/json",
      },
    ])
  })

  it("collects structured warnings for unknown/unsupported flags without swallowing the URL", () => {
    const parsed = parseCurl(
      `curl --retry 3 --cacert /etc/ssl/ca.pem --mystery-flag https://api.example.com/health`,
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request.url).toBe("https://api.example.com/health")
    const codes = parsed.request.warnings.map((w) => `${w.code}:${w.option}`)
    expect(codes).toContain("unsupportedOption:--retry")
    expect(codes).toContain("unsupportedOption:--cacert")
    expect(codes).toContain("unknownOption:--mystery-flag")
  })

  it("enforces defensive size, token, protocol, and command limits", () => {
    const tooLarge = "curl https://a.com -d '" + "x".repeat(CURL_CONVERTER_LIMITS.maxInputBytes + 10) + "'"
    const resLarge = parseCurl(tooLarge)
    expect(resLarge.ok).toBe(false)
    if (!resLarge.ok) expect(resLarge.error.code).toBe("inputTooLarge")

    const manyTokens = "curl https://a.com " + Array(CURL_CONVERTER_LIMITS.maxTokens + 5).fill("-s").join(" ")
    const resTokens = parseCurl(manyTokens)
    expect(resTokens.ok).toBe(false)
    if (!resTokens.ok) expect(resTokens.error.code).toBe("tooManyTokens")

    const badCmd = parseCurl("wget https://example.com")
    expect(badCmd.ok).toBe(false)
    if (!badCmd.ok) expect(badCmd.error.code).toBe("invalidCurlCommand")

    const badProto = parseCurl("curl ftp://files.example.com/a.zip")
    expect(badProto.ok).toBe(false)
    if (!badProto.ok) expect(badProto.error.code).toBe("unsupportedProtocol")

    const missingVal = parseCurl("curl https://example.com -H")
    expect(missingVal.ok).toBe(false)
    if (!missingVal.ok) expect(missingVal.error.code).toBe("missingOptionValue")
  })
})

describe("12-Language Code Generators, Escaping, and Mask Secrets", () => {
  it("generates idiomatic code for all 12 languages across all 4 presets without crashing", () => {
    for (const preset of Object.values(CURL_PRESETS)) {
      for (const language of ALL_12_LANGUAGES) {
        const res = convertCurlCommand(preset.command, { language })
        expect(res.ok, `preset=${preset.id} lang=${language}`).toBe(true)
        if (!res.ok) continue
        expect(res.code.length).toBeGreaterThan(20)
        expect(res.summary.filename).toContain(res.summary.extension)
      }
    }
  })

  it("switches between Native JSON object vs raw string body cleanly across languages", () => {
    const cmd = CURL_PRESETS["bearer-json"].command

    const pyNative = convertCurlCommand(cmd, { language: "python-requests", useNativeJson: true })
    expect(pyNative.ok).toBe(true)
    if (pyNative.ok) {
      expect(pyNative.code).toContain("json_data = {")
      expect(pyNative.code).toContain('"express": True')
      expect(pyNative.code).toContain("json=json_data")
    }

    const pyRaw = convertCurlCommand(cmd, { language: "python-requests", useNativeJson: false })
    expect(pyRaw.ok).toBe(true)
    if (pyRaw.ok) {
      expect(pyRaw.code).not.toContain("json=json_data")
      expect(pyRaw.code).toContain("data=data")
    }

    const goNative = convertCurlCommand(cmd, { language: "go-http", useNativeJson: true })
    expect(goNative.ok).toBe(true)
    if (goNative.ok) {
      expect(goNative.code).toContain("map[string]any{")
      expect(goNative.code).toContain('"encoding/json"')
    }

    const rustNative = convertCurlCommand(cmd, { language: "rust-reqwest", useNativeJson: true })
    expect(rustNative.ok).toBe(true)
    if (rustNative.ok) {
      expect(rustNative.code).toContain("serde_json::json!")
      expect(rustNative.code).toContain(".json(&payload)")
      // Rust HeaderName::from_bytes requires lowercase header names
      expect(rustNative.code).toContain('"content-type".as_bytes()')
      expect(rustNative.code).not.toContain('"Content-Type".as_bytes()')
    }

    // C# primitive JSON value compiles cleanly without CS0815
    const csPrim = convertCurlCommand(
      `curl https://api.example.com/flag -H 'Content-Type: application/json' -d 'true'`,
      { language: "csharp-httpclient", useNativeJson: true },
    )
    expect(csPrim.ok).toBe(true)
    if (csPrim.ok) {
      expect(csPrim.code).toContain("JsonSerializer.Serialize(true)")
      expect(csPrim.code).not.toContain('TryAddWithoutValidation("Content-Type"')
    }
  })

  it("emits only used imports in Go and accurate client-specific options in Python httpx vs requests", () => {
    const simpleGo = convertCurlCommand("curl https://api.example.com/ping", {
      language: "go-http",
    })
    expect(simpleGo.ok).toBe(true)
    if (simpleGo.ok) {
      expect(simpleGo.code).toContain('"net/http"')
      expect(simpleGo.code).not.toContain('"bytes"')
      expect(simpleGo.code).not.toContain('"os"')
      expect(simpleGo.code).not.toContain('"encoding/json"')
    }

    const optCmd = "curl -L -x http://proxy.local:8080 -m 10 https://api.example.com/data"
    const reqs = convertCurlCommand(optCmd, { language: "python-requests" })
    const httpx = convertCurlCommand(optCmd, { language: "python-httpx" })
    expect(reqs.ok && httpx.ok).toBe(true)
    if (reqs.ok && httpx.ok) {
      expect(reqs.code).toContain("allow_redirects=True")
      expect(reqs.code).toContain('proxies={"http": "http://proxy.local:8080"')
      expect(httpx.code).toContain("follow_redirects=True")
      expect(httpx.code).toContain('proxy="http://proxy.local:8080"')
    }
  })

  it("masks Authorization (preserving Bearer/Basic prefix), Cookie, secret headers, and -u password without falsely masking sec-fetch-*", () => {
    const cmd = `curl https://api.example.com/v1/me \\
      -H 'Authorization: Bearer secret_tok_999' \\
      -H 'X-API-Key: my_secret_key_888' \\
      -H 'Sec-Fetch-Mode: cors' \\
      -b 'sid=super_secret_cookie' \\
      -u 'alice:super_secret_pwd'`

    for (const language of ALL_12_LANGUAGES) {
      const res = convertCurlCommand(cmd, { language, maskSecrets: true })
      expect(res.ok, `maskSecrets lang=${language}`).toBe(true)
      if (!res.ok) continue
      expect(res.code).not.toContain("secret_tok_999")
      expect(res.code).not.toContain("my_secret_key_888")
      expect(res.code).not.toContain("super_secret_cookie")
      expect(res.code).not.toContain("super_secret_pwd")
      // Sec-Fetch-Mode must NOT be masked
      expect(res.code).toContain("cors")
      // Bearer prefix must be preserved
      expect(res.code).toContain("Bearer ")
      expect(res.summary.maskedEnvVars).toContain("API_TOKEN")
      expect(res.summary.maskedEnvVars).toContain("X_API_KEY")
    }

    // Spot check language-idiomatic env lookups
    const js = convertCurlCommand(cmd, { language: "javascript-fetch", maskSecrets: true })
    expect(js.ok && js.code).toContain("process.env.API_TOKEN")

    const py = convertCurlCommand(cmd, { language: "python-requests", maskSecrets: true })
    expect(py.ok && py.code).toContain("import os")
    expect(py.ok && py.code).toContain('os.environ.get("API_TOKEN", "")')

    const go = convertCurlCommand(cmd, { language: "go-http", maskSecrets: true })
    expect(go.ok && go.code).toContain('"os"')
    expect(go.ok && go.code).toContain('os.Getenv("API_TOKEN")')

    const rust = convertCurlCommand(cmd, { language: "rust-reqwest", maskSecrets: true })
    expect(rust.ok && rust.code).toContain('std::env::var("API_TOKEN")')
  })

  it("safely escapes quotes, backslashes, newlines, and template/interpolation markers in all 12 languages", () => {
    const trickyCmd = `curl -X POST https://api.example.com/echo \\
      -H $'X-Tricky: "quote" \\'single\\' \\\\slash \${js} #{rb} $php' \\
      --data-raw $'line1\\nline2\\r\\t"q" \\\\ $var #{interp} """'`

    for (const language of ALL_12_LANGUAGES) {
      const res = convertCurlCommand(trickyCmd, {
        language,
        useNativeJson: false,
        httpRawStyle: language === "http-raw" ? "raw" : "raw",
      })
      expect(res.ok, `escaping lang=${language}`).toBe(true)
      if (!res.ok) continue

      if (language === "php-curl") {
        // PHP double-quoted string must escape $ so $php / $var are not interpolated
        expect(res.code).toContain("\\$php")
        expect(res.code).toContain("\\$var")
      }
      if (language === "ruby-net-http") {
        // Ruby double-quoted string must escape # so #{rb} / #{interp} are not interpolated
        expect(res.code).toContain("\\#{rb}")
        expect(res.code).toContain("\\#{interp}")
      }
      if (language === "javascript-fetch" || language === "typescript-fetch") {
        // Double-quoted JSON.stringify does not execute ${js} and escapes newlines
        expect(res.code).toContain("\\n")
        expect(res.code).toContain('\\"quote\\"')
      }
      if (language === "http-raw") {
        // Raw HTTP/1.1 header must not inject CRLF
        const headerSection = res.code.split("\n\n")[0]
        expect(headerSection).toContain("X-Tricky:")
      }
    }

    // Also test HTTPie style
    const httpie = convertCurlCommand(trickyCmd, {
      language: "http-raw",
      httpRawStyle: "httpie",
    })
    expect(httpie.ok).toBe(true)
    if (httpie.ok) {
      expect(httpie.summary.extension).toBe(".sh")
      expect(httpie.code).toContain("http POST")
      expect(httpie.code).toContain("'\\''single'\\''")
    }
  })

  it("supports toggling includeImportsAndComments off for compact snippets", () => {
    const withImports = convertCurlCommand(CURL_PRESETS["bearer-json"].command, {
      language: "python-requests",
      includeImportsAndComments: true,
    })
    const withoutImports = convertCurlCommand(CURL_PRESETS["bearer-json"].command, {
      language: "python-requests",
      includeImportsAndComments: false,
    })
    expect(withImports.ok && withoutImports.ok).toBe(true)
    if (withImports.ok && withoutImports.ok) {
      expect(withImports.code).toContain("import requests")
      expect(withoutImports.code).not.toContain("import requests")
      expect(withoutImports.code).toContain("requests.post(")
    }
  })

  it("prefixes numeric-leading sensitive header env vars so JS/TS and Bash/HTTPie stay syntactically valid", () => {
    const cmd = `curl https://api.example.com/v1 -H '1-Token: secret123'`
    const js = convertCurlCommand(cmd, { language: "javascript-fetch", maskSecrets: true })
    expect(js.ok).toBe(true)
    if (js.ok) {
      expect(js.code).toContain("process.env.ENV_1_TOKEN")
      expect(js.code).not.toContain("process.env.1_TOKEN")
      expect(js.summary.maskedEnvVars).toEqual(["ENV_1_TOKEN"])
    }

    const httpie = convertCurlCommand(cmd, {
      language: "http-raw",
      httpRawStyle: "httpie",
      maskSecrets: true,
    })
    expect(httpie.ok).toBe(true)
    if (httpie.ok) {
      expect(httpie.code).toContain('"1-Token:$ENV_1_TOKEN"')
      expect(httpie.code).not.toContain("$1_TOKEN")
    }
  })

  it("handles HTTPie empty JSON {}, hyphen-leading JSON keys, and target-protocol proxy normalization", () => {
    const emptyJson = convertCurlCommand(`curl https://api.example.com/empty --json '{}'`, {
      language: "http-raw",
      httpRawStyle: "httpie",
      useNativeJson: true,
    })
    expect(emptyJson.ok).toBe(true)
    if (emptyJson.ok) {
      expect(emptyJson.code).toContain("printf '%s' '{}' | http POST")
    }

    const hyphenKey = convertCurlCommand(
      `curl https://api.example.com/flags --json '{"-v":"1"}'`,
      { language: "http-raw", httpRawStyle: "httpie", useNativeJson: true },
    )
    expect(hyphenKey.ok).toBe(true)
    if (hyphenKey.ok) {
      expect(hyphenKey.code).toContain(`printf '%s' '{"-v":"1"}' | http POST`)
      expect(hyphenKey.code).not.toContain("'-v=1'")
    }

    const httpProxy = convertCurlCommand(
      `curl -x 127.0.0.1:8080 http://plain.example.com/test`,
      { language: "http-raw", httpRawStyle: "httpie" },
    )
    expect(httpProxy.ok).toBe(true)
    if (httpProxy.ok) {
      expect(httpProxy.code).toContain("--proxy='http:http://127.0.0.1:8080'")
    }
  })

  it("normalizes scheme-less proxy URLs for Go/Ruby, adds default urlencoded Content-Type, and preserves Java multipart MIME", () => {
    const proxyCmd = `curl -x 127.0.0.1:8080 https://api.example.com/ping`
    const goProxy = convertCurlCommand(proxyCmd, { language: "go-http" })
    const rbProxy = convertCurlCommand(proxyCmd, { language: "ruby-net-http" })
    expect(goProxy.ok && rbProxy.ok).toBe(true)
    if (goProxy.ok && rbProxy.ok) {
      expect(goProxy.code).toContain('url.Parse("http://127.0.0.1:8080")')
      expect(rbProxy.code).toContain('URI.parse("http://127.0.0.1:8080")')
    }

    const formCmd = `curl https://api.example.com/login -d 'user=ada&pass=123'`
    const goForm = convertCurlCommand(formCmd, { language: "go-http" })
    const javaForm = convertCurlCommand(formCmd, { language: "java-httpclient" })
    const rawForm = convertCurlCommand(formCmd, { language: "http-raw", httpRawStyle: "raw" })
    expect(goForm.ok && javaForm.ok && rawForm.ok).toBe(true)
    if (goForm.ok && javaForm.ok && rawForm.ok) {
      expect(goForm.code).toContain('req.Header.Set("Content-Type", "application/x-www-form-urlencoded")')
      expect(javaForm.code).toContain('requestBuilder.header("Content-Type", "application/x-www-form-urlencoded")')
      expect(rawForm.code).toContain("Content-Type: application/x-www-form-urlencoded")
    }

    // Explicit -H 'Content-Type:' removal must NOT re-add default form Content-Type
    const removedCt = convertCurlCommand(
      `curl https://api.example.com/login -H 'Content-Type:' -d 'a=1'`,
      { language: "go-http" },
    )
    expect(removedCt.ok).toBe(true)
    if (removedCt.ok) {
      expect(removedCt.code).not.toContain("application/x-www-form-urlencoded")
    }

    // Java multipart non-file field preserves ;type=application/json MIME
    const javaMultipart = convertCurlCommand(CURL_PRESETS["multipart-upload"].command, {
      language: "java-httpclient",
    })
    expect(javaMultipart.ok).toBe(true)
    if (javaMultipart.ok) {
      expect(javaMultipart.code).toContain('Content-Disposition: form-data; name=\\"metadata\\"\\r\\n')
      expect(javaMultipart.code).toContain("Content-Type: application/json\\r\\n\\r\\n")
    }
  })
})
