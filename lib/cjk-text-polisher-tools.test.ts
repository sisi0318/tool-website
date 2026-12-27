import { describe, expect, it } from "vitest"

import {
  buildPairedDiffRows,
  CJK_POLISHER_LIMITS,
  CJK_POLISHER_PRESETS,
  CJK_POLISHER_SAMPLES,
  CjkPolisherError,
  computeInlineCharDiff,
  getUtf8ByteLength,
  polishCjkText,
} from "./cjk-text-polisher-tools"

describe("cjk-text-polisher-tools", () => {
  describe("Pangu spacing & unit attachment", () => {
    it("inserts halfwidth spaces between CJK and Latin/digits while keeping units attached", () => {
      const input = "使用Next.js16构建后速度提升50%以上,气温30°C与30℃高温下宽度100px内存16MB稳定运行."
      const result = polishCjkText(input)

      expect(result.output).toBe(
        "使用 Next.js16 构建后速度提升 50% 以上，气温 30°C 与 30℃ 高温下宽度 100px 内存 16MB 稳定运行。",
      )
      expect(result.stats.spacesAdded).toBeGreaterThanOrEqual(10)
      expect(result.hasChanges).toBe(true)
    })

    it("handles C++, C# and currency symbols adjacent to CJK", () => {
      const input = "推荐用C++语言或C#开发,课程售价$99元."
      const result = polishCjkText(input)

      expect(result.output).toBe("推荐用 C++ 语言或 C# 开发，课程售价 $99 元。")
    })

    it("removes accidental spaces between CJK characters and around fullwidth punctuation", () => {
      const input = "中 文 排 版 很 重要 ， 请 注意 （ 细节 ） 与 「 规范 」 。"
      const result = polishCjkText(input)

      expect(result.output).toBe("中文排版很重要，请注意（细节）与「规范」。")
      expect(result.stats.spacesRemoved).toBeGreaterThanOrEqual(8)
    })

    it("preserves Markdown list and heading spaces before fullwidth punctuation", () => {
      const input = "# 「总览」\n- （一）第一项\n1. 「有序列表」\n> “引用内容”"
      const result = polishCjkText(input)

      expect(result.output).toBe("# 「总览」\n- （一）第一项\n1. 「有序列表」\n> “引用内容”")
    })

    it("respects individual spacing toggles when disabled", () => {
      const input = "使用React框架 ， 中 文 测试"
      const result = polishCjkText(input, {
        addCjkLatinSpace: false,
        removeSpacesBetweenCjk: false,
        removeSpacesAroundFullwidthPunct: false,
      })

      expect(result.output).toBe(input)
      expect(result.hasChanges).toBe(false)
    })
  })

  describe("Context-aware punctuation normalization", () => {
    it("normalizes halfwidth punctuation in Chinese context while strictly protecting decimals, versions, times, thousands, filenames, and pure English", () => {
      const input = [
        "版本号为v1.2.3,圆周率是3.14,发布时间14:30,样本量1,024条!",
        "请编辑next.config.mjs文件(含TS配置);确认无误吗?",
        "注意:支持.txt和.md格式,如e.g.示例文件...",
        "1. 第一步:检查配置",
        "Hello, world! This is a pure English sentence (v1.2.3 at 14:30, 1,024 items, e.g. next.config.mjs).",
      ].join("\n")

      const result = polishCjkText(input)
      const lines = result.output.split("\n")

      expect(lines[0]).toBe("版本号为 v1.2.3，圆周率是 3.14，发布时间 14:30，样本量 1,024 条！")
      expect(lines[1]).toBe("请编辑 next.config.mjs 文件（含 TS 配置）；确认无误吗？")
      expect(lines[2]).toBe("注意：支持.txt 和.md 格式，如 e.g. 示例文件...")
      expect(lines[3]).toBe("1. 第一步：检查配置")
      expect(lines[4]).toBe(
        "Hello, world! This is a pure English sentence (v1.2.3 at 14:30, 1,024 items, e.g. next.config.mjs).",
      )
    })

    it("protects function call parentheses and English labels with colons", () => {
      const input = "调用render(app)渲染组件\nTODO: 请检查console.log(1, 2)输出"
      const result = polishCjkText(input)

      expect(result.output).toContain("render(app)")
      expect(result.output).toContain("TODO: 请检查 console.log(1, 2) 输出")
    })

    it("protects pure English clause after Chinese colon on the same line", () => {
      const input = "英文示例：Hello, world! This is fine."
      const result = polishCjkText(input)

      expect(result.output).toBe("英文示例：Hello, world! This is fine.")
    })
  })

  describe("Quote style conversion & fullwidth alphanumeric normalization", () => {
    it("converts straight quotes to curly quotes in CJK context without breaking English contractions", () => {
      const input = `这是"盘古之白"与'中文单引号', don't change "pure English" here.\nIt's fine.`
      const result = polishCjkText(input, { quoteStyle: "curly" })

      expect(result.output).toContain("这是“盘古之白”与‘中文单引号’")
      expect(result.output).toContain("don't")
      expect(result.output).toContain("It's fine.")
    })

    it("converts straight and curly quotes to corner quotes when quoteStyle is corner", () => {
      const input = `使用"盘古之白"和“弯引号”以及'单引号'。`
      const result = polishCjkText(input, { quoteStyle: "corner" })

      expect(result.output).toBe("使用「盘古之白」和「弯引号」以及『单引号』。")
    })

    it("normalizes fullwidth letters, digits, fullwidth decimal dots, and ideographic spaces", () => {
      const input = "版本Ｖ２．５发布：ＡＢＣ１２３\u3000测试"
      const result = polishCjkText(input)

      expect(result.output).toBe("版本 V2.5 发布：ABC123 测试")
      expect(result.stats.fullwidthNormalized).toBe(11)
    })

    it("trims trailing whitespace and collapses excess blank lines", () => {
      const input = "第一段   \n\n\n\n第二段\t\t"
      const result = polishCjkText(input)

      expect(result.output).toBe("第一段\n\n第二段")
      expect(result.stats.blankLinesCollapsed).toBe(2)
      expect(result.stats.spacesRemoved).toBeGreaterThanOrEqual(2)
    })
  })

  describe("AST / Markdown / Code / LaTeX / URL / HTML Protection Shield", () => {
    it("strictly preserves YAML Frontmatter, fenced code, inline code, LaTeX, HTML, bare URLs, emails, and Markdown link targets while polishing link labels", () => {
      const input = [
        "---",
        "title: Next.js16指南",
        "version: v1.2.3",
        "---",
        "",
        "请在`next.config.mjs`和``const a=1;你好,世界``中配置，访问[Next.js官方文档](https://nextjs.org/docs/v1.2.3?a=1&b=2)或![示例图片Next16](https://cdn.example.com/a_(1).png)。",
        "查看https://example.com/path_v1.2.3?x=1,2详情，联系dev@example.com.",
        "行内公式$E=mc^2$与HTML标签<span data-id=\"test123\">中文Next16</span>测试。",
        "",
        "```ts",
        'const msg = "你好,Next.js16!";',
        "```",
        "",
        "~~~python",
        'x = "测试123,不改动"',
        "~~~",
        "",
        "$$",
        "\\sum_{i=1}^{n} x_i = 1,024",
        "$$",
      ].join("\n")

      const result = polishCjkText(input)

      // YAML Frontmatter untouched
      expect(result.output).toContain("---\ntitle: Next.js16指南\nversion: v1.2.3\n---")
      // Inline code untouched
      expect(result.output).toContain("`next.config.mjs`")
      expect(result.output).toContain("``const a=1;你好,世界``")
      // Markdown link & image: label polished, destination strictly untouched
      expect(result.output).toContain("[Next.js 官方文档](https://nextjs.org/docs/v1.2.3?a=1&b=2)")
      expect(result.output).toContain("![示例图片 Next16](https://cdn.example.com/a_(1).png)")
      // Bare URL & email untouched, with clean spacing around CJK and sentence period normalized
      expect(result.output).toContain("查看 https://example.com/path_v1.2.3?x=1,2 详情，联系 dev@example.com。")
      // Inline LaTeX & HTML tags untouched
      expect(result.output).toContain("$E=mc^2$")
      expect(result.output).toContain('<span data-id="test123">中文 Next16</span>')
      // Fenced code blocks untouched
      expect(result.output).toContain('```ts\nconst msg = "你好,Next.js16!";\n```')
      expect(result.output).toContain('~~~python\nx = "测试123,不改动"\n~~~')
      // Block LaTeX untouched
      expect(result.output).toContain("$$\n\\sum_{i=1}^{n} x_i = 1,024\n$$")

      expect(result.stats.protectedBreakdown.frontmatter).toBe(1)
      expect(result.stats.protectedBreakdown.fencedCode).toBe(2)
      expect(result.stats.protectedBreakdown.inlineCode).toBe(2)
      expect(result.stats.protectedBreakdown.latex).toBe(2)
      expect(result.stats.protectedBreakdown.markdownLinks).toBe(2)
      expect(result.stats.protectedBreakdown.urlsAndEmails).toBe(2)
      expect(result.stats.protectedBreakdown.htmlTags).toBe(2)
      expect(result.stats.protectedBlocks).toBe(13)
    })

    it("handles literal Private Use Area characters safely without sentinel collision", () => {
      const input = "特殊符号\uE000\uE010\uE001测试Next16"
      const result = polishCjkText(input)
      expect(result.output).toBe("特殊符号\uE000\uE010\uE001测试 Next16")
    })

    it("allows disabling Markdown/code protection when protectMarkdownAndCode is false", () => {
      const input = "行内`测试Next16`与普通文本Next16"
      const result = polishCjkText(input, { protectMarkdownAndCode: false })
      expect(result.output).toBe("行内`测试 Next16`与普通文本 Next16")
      expect(result.stats.protectedBlocks).toBe(0)
    })
  })

  describe("PDF / OCR Line-Break Reflower", () => {
    it("preserves paragraph breaks when a noticeably shorter line ends with strong sentence punctuation", () => {
      const input = [
        "这是一个长度比较标准的中文自然段第一行内容，用于建立该段落的参考视觉宽度，",
        "紧接着第二行也是同样接近满宽的续行内容，并且一直写到行尾才遇到完整句号。",
        "短句结束。",
        "下一段的新内容从这里重新开始书写，应当保持独立成段。",
      ].join("\n")

      const result = polishCjkText(input, CJK_POLISHER_PRESETS["pdf-ocr"])
      const lines = result.output.split("\n")
      expect(lines).toHaveLength(2)
      expect(lines[0]).toContain("短句结束。")
      expect(lines[1]).toBe("下一段的新内容从这里重新开始书写，应当保持独立成段。")
    })
    it("joins CJK lines seamlessly, joins English lines with space, and rejoins hyphenated words", () => {
      const input = [
        "深度学习模型在中文长文本",
        "处理任务上表现优异，特别是新",
        "提出的algo-",
        "rithm能够显著降低显存开销。",
        "",
        "This paper introduces a fast",
        "trans-",
        "former architecture for",
        "document processing.",
      ].join("\n")

      const result = polishCjkText(input, CJK_POLISHER_PRESETS["pdf-ocr"])

      expect(result.output).toBe(
        [
          "深度学习模型在中文长文本处理任务上表现优异，特别是新提出的 algorithm 能够显著降低显存开销。",
          "",
          "This paper introduces a fast transformer architecture for document processing.",
        ].join("\n"),
      )
      expect(result.stats.hyphensJoined).toBe(2)
      expect(result.stats.lineBreaksUnwrapped).toBe(6)
    })

    it("preserves headings, bullet/ordered/Chinese lists, blockquotes, tables, fenced code, blank lines, and indented paragraphs after sentence end", () => {
      const input = [
        "# 第一章 实验背景",
        "第一段正文在句末结束。",
        "    第二段采用首行缩进，",
        "应当作为独立自然段保留。",
        "- 列表项一",
        "- 列表项二",
        "1. 有序项一",
        "（一）中文括号条目",
        "> 引用行一",
        "> 引用行二",
        "| 列A | 列B |",
        "| --- | --- |",
        "| 1 | 2 |",
        "```js",
        "const a = 1",
        "const b = 2",
        "```",
      ].join("\n")

      const result = polishCjkText(input, CJK_POLISHER_PRESETS["pdf-ocr"])
      const lines = result.output.split("\n")

      expect(lines[0]).toBe("# 第一章 实验背景")
      expect(lines[1]).toBe("第一段正文在句末结束。")
      expect(lines[2]).toBe("    第二段采用首行缩进，应当作为独立自然段保留。")
      expect(lines[3]).toBe("- 列表项一")
      expect(lines[4]).toBe("- 列表项二")
      expect(lines[5]).toBe("1. 有序项一")
      expect(lines[6]).toBe("（一）中文括号条目")
      expect(lines[7]).toBe("> 引用行一")
      expect(lines[8]).toBe("> 引用行二")
      expect(lines[9]).toBe("| 列 A | 列 B |")
      expect(lines[10]).toBe("| --- | --- |")
      expect(lines[11]).toBe("| 1 | 2 |")
      expect(lines[12]).toBe("```js")
      expect(lines[13]).toBe("const a = 1")
      expect(lines[14]).toBe("const b = 2")
      expect(lines[15]).toBe("```")
    })

    it("does not drop hyphens from non-lowercase continuation like UTF-\\n8 or double-dash", () => {
      const input = "编码格式UTF-\n8支持"
      const result = polishCjkText(input, CJK_POLISHER_PRESETS["pdf-ocr"])
      expect(result.stats.hyphensJoined).toBe(0)
      expect(result.output).toContain("UTF- 8")
    })
  })

  describe("Presets, Samples, Diff Helpers & 2 MB Size Guard", () => {
    it("processes all 3 built-in samples cleanly with expected statistics", () => {
      for (const sampleId of ["markdown", "pdf-ocr", "copywriting"] as const) {
        const sample = CJK_POLISHER_SAMPLES[sampleId]
        const res = polishCjkText(sample.content, CJK_POLISHER_PRESETS[sample.preset])
        expect(res.hasChanges).toBe(true)
        expect(res.stats.totalChanges).toBeGreaterThan(0)
      }
    })

    it("computes inline character diff spans and paired diff rows", () => {
      const inline = computeInlineCharDiff("使用React19!", "使用 React19！")
      expect(inline.newSpans.some((s) => s.type === "added" && s.text === " ")).toBe(true)
      expect(inline.oldSpans.some((s) => s.type === "removed" && s.text === "!")).toBe(true)
      expect(inline.newSpans.some((s) => s.type === "added" && s.text === "！")).toBe(true)

      const paired = buildPairedDiffRows("第一行\n使用React19!", "第一行\n使用 React19！")
      expect(paired.unchanged).toBe(1)
      expect(paired.rows.some((r) => r.kind === "modified")).toBe(true)
    })

    it("rejects inputs exceeding the 2 MB UTF-8 size limit with CjkPolisherError", () => {
      const oversized = "中".repeat(700_000) // ~2.1 MB in UTF-8
      expect(getUtf8ByteLength(oversized)).toBeGreaterThan(CJK_POLISHER_LIMITS.maxInputBytes)

      expect(() => polishCjkText(oversized)).toThrow(CjkPolisherError)
      try {
        polishCjkText(oversized)
      } catch (err) {
        expect(err).toBeInstanceOf(CjkPolisherError)
        expect((err as CjkPolisherError).code).toBe("inputTooLarge")
      }
    })
  })
})
