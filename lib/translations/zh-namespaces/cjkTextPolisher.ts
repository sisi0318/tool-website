/** 「cjkTextPolisher」的中文文案：只随用到它的页面加载，调用处写 useTranslations("cjkTextPolisher", zhCjkTextPolisher) */
export const zhCjkTextPolisher = {
  title: "中英文混排规范化与 PDF 断行清洗",
  description:
    "浏览器纯本地 AST 结构保护态排版引擎：自动补齐盘古之白中英数空格、上下文感知修正中文标点与引号、无缝缝合 PDF / OCR 伪硬回车并还原英文连字符断词，同时逐处高亮 Diff 变更。",
  localPrivacyBadge: "纯本地运行 · AST 代码/公式/链接零误伤",

  // Presets & Samples
  presetsLabel: "快捷预设",
  presetMarkdown: "技术文档 Markdown",
  presetPdfOcr: "PDF · OCR 断行清洗",
  presetCopywriting: "日常文案精修",
  samplesLabel: "一键示例",
  sampleMarkdown: "Markdown 技术文档",
  samplePdfOcr: "PDF / OCR 论文断行",
  sampleCopywriting: "产品公告文案",

  // Rule Controls
  rulesCardTitle: "排版与保护规则配置",
  ruleGroupProtection: "结构保护与 PDF 断行",
  ruleGroupSpacing: "盘古之白间距",
  ruleGroupPunctuation: "标点、引号与全角清理",
  ruleProtectMarkdownLabel: "保护 Markdown / 代码 / URL / 公式结构",
  ruleProtectMarkdownHint:
    "原样保护 YAML Frontmatter、围栏与行内代码、LaTeX 公式、HTML 标签、裸 URL、Email 及链接目标地址",
  ruleUnwrapPdfLabel: "智能缝合 PDF / OCR 伪硬回车",
  ruleUnwrapPdfHint: "中文无缝直连、英文补空格，同时完整保留标题、列表、表格、引用块、空行与缩进分段",
  ruleJoinHyphenLabel: "还原英文跨行连字符断词",
  ruleJoinHyphenHint: "自动拼接如 algo- 换行 rithm 为 algorithm",
  rulePanguSpaceLabel: "中英 / 数字自动补齐半角空格",
  rulePanguSpaceHint: "遵循盘古之白规范，并保持 50%、30°C、100px、16MB 等数字单位贴合",
  ruleRemoveCjkSpaceLabel: "清理汉字间误插空格",
  ruleRemoveFwPunctSpaceLabel: "清理中文全角标点两侧多余空格",
  ruleNormalizePunctLabel: "上下文感知修正半角标点为全角",
  ruleNormalizePunctHint:
    "自动避开小数 3.14、版本号 v1.2.3、时间 14:30、千分位 1,024、文件名与纯英文句子",
  ruleQuoteStyleLabel: "中文语境引号风格",
  quoteStyleNone: "保持原样",
  quoteStyleCurly: "中文弯引号（“...”）",
  quoteStyleCorner: "直角引号（「...」）",
  ruleFullwidthAlnumLabel: "全角字母 / 数字 / 空格转半角",
  ruleTrimTrailingLabel: "清理行尾多余空白",
  ruleCollapseBlankLinesLabel: "压缩连续多余空行",
  resetRulesBtn: "恢复默认",

  // Editor & Toolbar
  inputPanelTitle: "原始文本输入",
  inputTextareaLabel: "待润色原文输入框",
  inputPlaceholder:
    "在此粘贴 Markdown 技术文档、PDF / OCR 复制文本或中英文混排文案，也可直接拖放 .txt / .md 文件（上限 2 MB）...",
  uploadBtn: "导入文件",
  pasteBtn: "粘贴",
  clearBtn: "清空",
  applyOutputToInputBtn: "覆盖回输入",
  dropHint: "松开即可读取本地 .txt / .md 文本文件（上限 2 MB）",
  charLineSummary: "{chars} 字符 · {lines} 行",

  // Output & Diff
  outputPanelTitle: "规范化结果",
  viewModeLabel: "结果视图切换",
  viewModeOutput: "最终文本",
  viewModeDiff: "逐处变更 Diff 高亮",
  copyOutputBtn: "复制结果",
  copiedBtn: "已复制",
  copyDiffBtn: "复制 Diff",
  downloadTxtBtn: "下载 .txt",
  downloadMdBtn: "下载 .md",
  copySuccess: "已复制到剪贴板",
  downloadSuccess: "已下载 {filename}",
  appliedToInputToast: "已将规范化结果回填到输入框",
  emptyOutputHint: "在左侧粘贴、输入或拖入文本，即可实时查看规范化结果与逐处 Diff 高亮。",
  diffNoChangesHint: "当前规则下原文已符合规范，没有产生任何改动。",
  diffLineNumbersToggle: "显示行号",
  diffOnlyChangesToggle: "仅看变更行",
  diffTruncatedNotice: "差异行数较多，当前仅展示前 {limit} 行；完整文本可直接复制或下载。",
  diffSummaryBadge: "+{added} / -{removed} 行变更",
  diffLegendRemoved: "修改前",
  diffLegendAdded: "修改后",

  // Stats Badges
  statsTitle: "规则命中统计",
  statSpacesAdded: "补齐空格 {count}",
  statSpacesRemoved: "清理空格 {count}",
  statPunctuationFixed: "修正标点 {count}",
  statLineBreaksUnwrapped: "缝合断行 {count}",
  statHyphensJoined: "还原断词 {count}",
  statFullwidthNormalized: "半角化 {count}",
  statProtectedBlocks: "受保护片段 {count}",
  statProtectedDetail:
    "Frontmatter {frontmatter} · 代码块 {fencedCode} · 行内代码 {inlineCode} · 公式 {latex} · 链接 {markdownLinks} · URL/邮箱 {urlsAndEmails} · HTML {htmlTags}",

  // Cross-Tool Handoffs & Distinct SendToMenu Sources
  quickHandoffLabel: "联动站内工具",
  openInMarkdownBtn: "送往 Markdown 预览",
  openInDocConverterBtn: "送往 Word 互转",
  openInTextStatsBtn: "送往字数统计",
  sendSourceOutput: "混排规范化最终文本",
  sendSourceDiff: "混排规范化 Unified Diff",

  // Incoming transfer & Error Messages
  incomingLoadedNotice: "已载入来自其他工具的文本内容",
  errorTitle: "处理提示",
  errorInputTooLarge: "输入内容超过 2 MB 安全上限，请拆分后再处理。",
  errorFileNotText: "该文件不是有效的 UTF-8 或 UTF-16 文本文件。",
  errorFileReadFailed: "读取文件失败，请重试。",
}
