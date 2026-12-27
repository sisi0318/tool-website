/**
 * 全站工具目录 —— 单一事实来源。
 *
 * 同一批工具此前散在 7 处手写维护（SEO 元数据、工作台搜索索引、路由栏翻译键、
 * 分类映射、sitemap、首页精选、47 个 layout.tsx），任何一处漏改都会静默出问题：
 * 搜索索引就曾漏掉 currency 与 time，导致搜「汇率」「时间戳」永远没有结果。
 *
 * 本文件只放纯数据，不引入 React —— 服务端的 sitemap / layout 与客户端都能直接用。
 * 图标与动态加载的组件属于 React 关注点，放在 app/tools/tool-components.tsx，
 * 由 lib/tool-registry.test.ts 断言两边覆盖同一批 id。
 */

export type ToolCategoryId = "developer" | "security" | "image" | "text" | "network" | "life"

/**
 * 工作台搜索的功能点：[展示名, 说明, 打开工具时传的 feature 参数]。
 * 参数缺省时传展示名 —— hash / crypto / encoding 按算法名匹配正好能用；
 * json、密码生成器认的是 format / minify / passphrase 这类固定值，需要显式给出。
 */
export type ToolSearchFeature = readonly [name: string, description?: string, param?: string]

export interface ToolCatalogEntry {
  /** 路由片段，同时是画布之外全站使用的工具 id */
  id: string
  /** lib/translations.ts 中 tools.<translationKey>.name 的键 */
  translationKey: string
  category: ToolCategoryId
  /** 独立工具页的 SEO 标题与描述（站点主语言为中文） */
  seo: { title: string; description: string }
  features: readonly ToolSearchFeature[]
  /** 只用于搜索的别名：英文词、缩写与常见叫法，如 hash 的 md5 / 哈希 / checksum */
  keywords?: readonly string[]
  /**
   * 能接收“继续处理 → 在工具中打开”传来的哪类数据（页面里用 useIncomingInput 接收）。
   * "file" 包含图片。没有这一项的工具不会出现在选择列表里。
   */
  accepts?: readonly ToolInputKind[]
}

export type ToolInputKind = "text" | "image" | "file"

/** 这个工具能不能接收某一类数据；接收任意文件的工具也能接收图片 */
export function toolAccepts(entry: Pick<ToolCatalogEntry, "accepts">, kind: ToolInputKind): boolean {
  const accepts = entry.accepts ?? []
  return accepts.includes(kind) || (kind === "image" && accepts.includes("file"))
}

export const TOOL_CATALOG: readonly ToolCatalogEntry[] = [
  {
    id: "har", translationKey: "harTools", category: "network",
    seo: { title: "HAR 网络日志分析", description: "本地读取浏览器 HAR 网络日志，筛选慢请求、失败请求与重复请求，查看请求瀑布图、耗时与头部正文，并导出 CSV / JSON 摘要。" },
    features: [["HAR / 请求瀑布图", "Local HTTP Archive viewer with per-phase timings and page filters"], ["慢请求 / 失败 / 重复", "Latency percentiles, HTTP errors, network failures and repeated URLs"], ["请求详情 / 摘要导出", "Review headers and bounded body text, export filtered reports with URL masking"]],
  },
  {
    id: "image-diff", translationKey: "imageDiff", category: "image", accepts: ["image"],
    seo: { title: "图片对比与差异高亮", description: "在本地滑动对照或透明叠加两张图片，按像素高亮差异，支持不同尺寸、居中对齐、位置偏移、阈值调节与 PNG / JSON 导出。" },
    features: [["图片滑动 / 叠加对比", "Wipe slider and opacity overlay for design and screenshot comparison"], ["像素差异高亮", "Threshold, transparency-aware comparison and changed-pixel bounds"], ["尺寸 / 位置对齐", "Original-size top-left or centered alignment with pixel offsets"]],
  },
  {
    id: "image-table", translationKey: "imageTable", category: "image", accepts: ["image"],
    seo: { title: "截图表格识别", description: "本地将表格截图识别为可编辑行列，支持网格线检测、分隔线调整、原图校对与 CSV / Excel 导出，保留编号、空白与多行文字。" },
    features: [["截图转表格 / Excel", "Local OCR to editable rows and columns, CSV and XLSX export"], ["网格线 / 行列校正", "Detect table borders, infer text alignment and adjust boundaries"], ["单元格校对", "Review uncertain text, preserve identifiers, blank cells and multiline content"]],
  },
  {
    id: "image-redact", translationKey: "imageRedact", category: "image", accepts: ["image"],
    seo: { title: "图片隐私打码", description: "本地检测截图中的手机号、邮箱和身份证号码，手动画框与微调选区，确认后以纯色覆盖像素，导出 PNG 或 JPEG 图片。" },
    features: [["隐私检测 / 打码", "Find phone numbers, emails and Chinese identity numbers with local OCR"], ["手动画框 / 选区确认", "Review, adjust and select regions before opaque pixel redaction"], ["安全图片导出", "Flatten selected masks into PNG or JPEG without source metadata"]],
  },
  {
    id: "image-batch", translationKey: "imageBatch", category: "image", accepts: ["image"],
    seo: { title: "图片批量处理", description: "本地批量 OCR、压缩图片、调整尺寸与转换 JPEG / PNG / WebP，支持逐项进度、取消后继续、失败重试、文本校对和 ZIP 下载。" },
    features: [["批量 OCR", "Recognize multiple images with one local model session"], ["批量压缩 / 转换", "Resize and convert PNG JPEG WebP images in a bounded queue"], ["队列 / ZIP 打包", "Retry failed files, retain completed work and export unique filenames"]],
  },
  {
    id: "ocr", translationKey: "ocr", category: "image", accepts: ["image"],
    seo: { title: "OCR 图片与 PDF 文字识别", description: "浏览器本地使用 PaddleOCR 识别中英文、小字、长截图和 PDF 扫描件，支持逐行核对、TXT / JSON 导出和可搜索 PDF。" },
    keywords: ["文字识别", "图片转文字", "提取文字"],
    features: [["OCR 文字识别", "Chinese and English image to text with PaddleOCR"], ["截图 / 小字 / 长图", "Local screenshot recognition with overlapping crops"], ["识别框 / 文本导出", "Review confidence, edit text, export TXT and JSON"], ["PDF OCR / 可搜索扫描件", "Recognize selected PDF pages, correct lines and export searchable PDFs"]],
  },
  {
    id: "image-to-svg", translationKey: "imageToSvg", category: "image", accepts: ["image"],
    seo: { title: "图片转 SVG", description: "浏览器本地将 PNG、JPEG、WebP 描摹成真实 SVG 路径，支持像素保真、平滑轮廓、黑白处理、精度调节与原图叠加对比。" },
    features: [["图片矢量化", "PNG JPEG WebP to SVG paths, processed locally"], ["像素保真 / 平滑描摹", "Faithful pixel contours or smooth vector curves"], ["精度与原图对比", "Color precision, tracing resolution and overlay comparison"]],
  },
  {
    id: "svg-optimizer", translationKey: "svgOptimizer", category: "image", accepts: ["image", "file", "text"],
    seo: {
      title: "SVG 压缩优化与前端组件转码",
      description: "浏览器本地 Worker 运行 SVGO 引擎无损压缩 SVG，实时统计原始与真实 Gzip 体积缩减、支持 DOMPurify 安全预览与滑动对比，并一键转为 React JSX/TSX、Vue 3 SFC 组件、紧凑 CSS Data URI 及多倍 PNG / WebP 光栅图。",
    },
    keywords: [
      "svg", "svgo", "svgomg", "svgr", "svg压缩", "svg优化", "svg转jsx", "svg转tsx",
      "svg转react", "svg转vue", "svg转png", "data uri", "svg optimizer", "svg minify",
    ],
    features: [
      ["SVGO 压缩优化", "Visual SVGO browser optimization with presets, float precision, plugin toggles and real Gzip savings", "optimize"],
      ["React / Vue 组件转码", "Zero-dependency SVG to React JSX/TSX and Vue 3 SFC with camelCase attrs, style objects and currentColor", "component"],
      ["紧凑 Data URI & 光栅导出", "Compact percent-encoded CSS Data URI, Base64, and 1x/2x/3x/custom PNG & WebP raster export", "export"],
    ],
  },
  {
    id: "image-watermark", translationKey: "imageWatermark", category: "image", accepts: ["image"],
    seo: {
      title: "证件防盗斜铺水印与批量图片 EXIF 无损抹除器",
      description: "浏览器本地为身份证/营业执照添加抗 AI 抹除斜铺防盗水印，多图批量叠加透明 Logo 与角标并打包 ZIP，以及零画质损失二进制剥离 JPEG/PNG/WebP 的 EXIF、GPS 与 XMP 隐私元数据。",
    },
    keywords: [
      "证件水印", "身份证水印", "防盗水印", "图片水印", "批量水印", "logo水印",
      "去exif", "清除gps", "无损去exif", "隐私抹除", "exif stripper", "image watermark",
    ],
    features: [
      ["证件防盗斜铺水印", "Anti-theft diagonal ID card & license watermark with stroke, dual colors, and anti-AI micro-noise", "id"],
      ["批量 Logo / 角标水印", "Batch transparent PNG/SVG logo & corner text watermarking with 9-grid anchors and ZIP export", "batch"],
      ["无损 EXIF / GPS 抹除", "Lossless binary segment/chunk stripping for JPEG, PNG, and WebP with exifr before/after audit", "strip"],
    ],
  },
  {
    id: "favicon-generator", translationKey: "faviconGenerator", category: "image", accepts: ["image", "text"],
    seo: {
      title: "Favicon .ico 与全平台 PWA 应用图标生成器",
      description: "上传 PNG / JPEG / WebP / SVG 或使用文字与 Emoji 徽标设计器，通过高质量阶梯降采样生成多图层 favicon.ico、Apple Touch、带 80% 安全区的 Maskable PWA 图标、自适应 favicon.svg、HTML 标签与 site.webmanifest。",
    },
    keywords: [
      "favicon", "ico", "favicon.ico", "pwa图标", "应用图标", "apple-touch-icon",
      "maskable", "webmanifest", "site.webmanifest", "emoji图标", "favicon generator",
    ],
    features: [
      ["文字 / Emoji 徽标设计", "Design icons from 1-4 characters or Emoji with gradients, padding, radius and presets", "badge"],
      ["Logo 上传与多图层 ICO", "Upload PNG/JPEG/WebP/SVG (DOMPurify sanitized) and pack multi-size binary favicon.ico", "logo"],
      ["PWA Maskable / Apple Touch", "180px opaque iOS icon, 512px maskable icon with 80% safe-zone preview, SVG and ZIP pack", "pwa"],
    ],
  },
  {
    id: "gif-studio", translationKey: "gifStudio", category: "image", accepts: ["image"],
    seo: {
      title: "多帧 GIF 动图合成与逐帧拆解器",
      description: "浏览器本地将多张 PNG / JPEG / WebP / SVG 合成为透明或实底循环 GIF89a 动图（支持正放/倒放/往返、自定义帧延迟与 NETSCAPE2.0 循环次数），并支持纯 TS 全画布无残影逐帧拆解 GIF / 动态 WebP / APNG、打包 PNG ZIP 与一键回送重编。",
    },
    keywords: [
      "gif", "gif合成", "gif制作", "gif拆帧", "动图分解", "gif maker",
      "gif splitter", "png转gif", "图片转gif", "倒放gif", "ping-pong", "gif studio",
    ],
    features: [
      ["多帧 GIF 动图合成", "Combine PNG, JPEG, WebP, and SVG frames into looping GIF89a with transparent or solid canvas", "make"],
      ["动图逐帧无残影拆解", "Decode GIF87a/89a (full disposal, interlace, sub-frames) and animated WebP/APNG into PNG ZIP", "split"],
      ["正放 / 倒放 / 往返重编", "Reorder frames, tweak per-frame ms delays, reverse or ping-pong, and loop split frames back to maker", "ping-pong"],
    ],
  },
  {
    id: "video-studio", translationKey: "videoStudio", category: "image", accepts: ["file"],
    seo: {
      title: "WebCodecs 纯本地视频剪辑、硬件压缩与录屏转 GIF 工作台",
      description: "基于浏览器原生 WebCodecs 与 Mediabunny 纯本地处理 MP4 / WebM / MOV / MKV 视频：毫秒级起止裁剪、GPU 硬件加速压缩缩放（自动偶数像素对齐）、一键静音或提取 M4A / WebM / WAV 音轨，以及录屏直转动态 GIF89a，隐私视频零上传。",
    },
    keywords: [
      "视频剪辑", "视频裁剪", "视频压缩", "视频转gif", "录屏转gif", "视频静音", "提取音轨",
      "webcodecs", "mp4裁剪", "webm", "mediabunny", "video trim", "video compress", "video to gif",
    ],
    features: [
      ["视频裁剪 (MP4 / WebM)", "Trim local MP4, WebM, MOV, and MKV videos with dual-handle timeline and millisecond cues", "trim"],
      ["硬件压缩与分辨率缩放", "GPU-accelerated WebCodecs bitrate compression, 1080p/720p/480p/custom even-aligned scaling & FPS cap", "compress"],
      ["静音与提取音轨", "Strip audio tracks for silent sharing or extract standalone M4A, WebM, and WAV audio", "audio"],
      ["录屏 / 视频转动态 GIF", "Extract video frames with memory budgets and encode animated GIF89a with downstream SendToMenu", "to-gif"],
    ],
  },
  {
    id: "screenshot-beautifier", translationKey: "screenshotBeautifier", category: "image", accepts: ["image"],
    seo: {
      title: "截图美化与社交分享卡片 (Open Graph) 工作台",
      description: "纯浏览器 Canvas 2D 截图美化与 Open Graph 社交分享卡片工坊：支持全局 Ctrl+V 粘贴截图、自动提取截图主色配渐变、胶片颗粒纹理、macOS 与浏览器拟真窗口壳、多平台画布比例与 1200×630 / 小红书高清分享图导出。",
    },
    keywords: [
      "截图美化", "套壳", "mac窗口", "背景渐变", "小红书封面", "社交分享卡片", "open graph",
      "og图", "og card", "shots", "pika", "ray.so", "screenshot beautifier", "mockup",
    ],
    features: [
      ["截图美化套壳", "Frame screenshots with dominant-color gradients, film grain, macOS/browser chrome, shadows and multi-aspect ratios", "beautify"],
      ["社交分享卡片 (OG)", "Design 1200×630 Open Graph, X 16:9, Xiaohongshu 3:4 and 1:1 social cards with mixed CJK/Latin auto-wrap", "og-card"],
    ],
  },
  {
    id: "pdf-to-image", translationKey: "pdfToImage", category: "image", accepts: ["file"],
    seo: { title: "PDF 转高清图片、拼接长图与内嵌原图提取", description: "浏览器本地将 PDF 逐页渲染为 72 / 150 / 300 DPI 高清 PNG / JPEG / WebP 图片、多页拼接无缝竖向长图，或无损提取 PDF 内嵌原始 JPEG / PNG 图片并打包 ZIP。" },
    keywords: ["pdf转图片", "pdf转长图", "提取pdf图片", "pdf to png", "pdf to jpg", "pdf to webp", "pdf stitch", "extract pdf images"],
    features: [
      ["PDF 转图片", "Render PDF pages at 72 / 150 / 300 DPI to PNG, JPEG or WebP with ZIP download", "pages"],
      ["PDF 转长图", "Stitch multiple PDF pages vertically into a seamless high-resolution long image", "long"],
      ["提取 PDF 图片", "Extract lossless original DCTDecode JPEGs and PNG images embedded inside PDFs", "extract"],
    ],
  },
  {
    id: "pdf-watermark", translationKey: "pdfWatermark", category: "developer", accepts: ["file"],
    seo: {
      title: "PDF 防盗水印、骑缝章与元数据隐私清洗",
      description: "浏览器本地为 PDF 添加斜铺中文文字水印、透明 PNG 印章与多页等分骑缝章，支持防删全页扁平栅格化与 Document Info / XMP 隐私元数据彻底抹除。",
    },
    keywords: ["pdf水印", "pdf骑缝章", "pdf印章", "pdf元数据清除", "xmp清洗", "防删水印", "pdf watermark", "straddle seal", "pdf metadata"],
    features: [
      ["PDF 防盗水印 / 印章", "Add tiled or anchored Chinese text watermarks and transparent PNG stamps with shared XObject", "watermark"],
      ["PDF 骑缝章", "Slice transparent PNG seals evenly across multiple pages along the binding or outer edge", "straddle"],
      ["PDF 元数据清洗", "Inspect, strip, or rewrite Document Info, Catalog/Page XMP streams, and PieceInfo", "metadata"],
    ],
  },
  {
    id: "pdf-security-compress", translationKey: "pdfSecurityCompress", category: "developer", accepts: ["file"],
    seo: {
      title: "PDF 密码加解密、权限解锁与体积瘦身器",
      description: "浏览器本地 Worker 运行 QPDF WASM，探测 PDF 安全权限矩阵、移除已知密码或所有者限制、施加 AES-256 / AES-128 细粒度权限锁，并提供无损对象流重压缩与扫描件 DPI 栅格瘦身。",
    },
    keywords: [
      "pdf加密", "pdf解密", "pdf去密码", "pdf解锁", "pdf权限", "pdf压缩", "pdf瘦身",
      "aes-256", "qpdf", "pdf unlock", "pdf protect", "pdf encrypt", "pdf decrypt", "pdf compress",
    ],
    features: [
      ["PDF 密码解密与权限解锁", "Inspect encryption/permissions and unlock known-password or owner-restricted PDFs via QPDF WASM", "unlock"],
      ["PDF AES-256 加密与权限锁", "Encrypt PDFs with AES-256 / AES-128 and fine-grained print, copy, modify, and accessibility locks", "protect"],
      ["PDF 无损压缩与扫描件瘦身", "Lossless QPDF object-stream/Flate recompression with optional linearization or DPI JPEG raster shrink", "compress"],
    ],
  },
  {
    id: "pdf", translationKey: "pdfTools", category: "developer",
    seo: { title: "PDF 页面工具", description: "浏览器本地合并、拆分、选择、重排、旋转 PDF 页面并添加页码，支持图片转 PDF、扫描件 OCR 和可搜索 PDF 导出。" },
    keywords: ["合并 pdf", "拆分 pdf"],
    features: [["PDF 合并 / 拆分", "Merge documents or split selected pages into groups"], ["PDF 重排 / 旋转", "Reorder, select and rotate pages with preview"], ["图片转 PDF", "PNG/JPEG and EXIF orientation"], ["PDF 页码", "Page numbers aligned to rotated and cropped pages"], ["扫描件 OCR", "PDF text recognition and searchable document export"]],
  },
  {
    id: "sqlite", translationKey: "sqliteTools", category: "developer", accepts: ["file"],
    seo: { title: "SQLite 文件查看器", description: "在浏览器本地打开 SQLite 数据库，浏览表、视图、索引和结构，执行只读 SQL，预览 BLOB 并导出 CSV 或 JSON。" },
    keywords: ["db", "数据库"],
    features: [["SQLite 数据库", "Local database files, tables, views and indexes"], ["只读 SQL", "Bounded worker queries with exact 64-bit integers"], ["BLOB / 数据导出", "Binary preview, CSV and JSON result export"]],
  },
  {
    id: "binary-codec", translationKey: "binaryCodecTools", category: "developer", accepts: ["text", "file"],
    seo: { title: "MessagePack / CBOR 编解码", description: "浏览器本地 MessagePack 与 CBOR 编解码，支持二进制文件、Hex、Base64 和扩展 JSON，保留大整数、字节串、映射键与标签。" },
    features: [["MessagePack", "Binary serialization, 64-bit integers and extension payloads"], ["CBOR", "Tags, bignums, indefinite containers and simple values"], ["扩展 JSON", "Lossless bytes, maps, special numbers and tagged values"]],
  },
  {
    id: "url", translationKey: "urlTools", category: "network", accepts: ["text"],
    seo: { title: "URL 解析与参数编辑", description: "本地解析和重新组装 URL，保留重复查询参数、顺序和原始编码，编辑主机端口路径并查看百分号解码、IDN 域名及片段。" },
    features: [["URL 解析", "URL components, IDN, IPv6 and relative references"], ["查询参数", "Retain duplicate parameters, flags and query order"], ["URL 编辑 / 解码", "Edit and rebuild query strings without losing raw encodings"]],
  },
  {
    id: "text-lines", translationKey: "textLinesTools", category: "text", accepts: ["text"],
    seo: { title: "文本行处理", description: "浏览器本地文本行去重、自然与精确数值排序、空白清理、添加前后缀、列提取及文本集合并集交集差集。" },
    features: [["去重 / 排序", "Deduplicate, natural and exact numeric sorting"], ["空白 / 前后缀", "Trim lines, remove blanks, add prefix and suffix"], ["列提取", "Extract and reorder delimited columns"], ["集合操作", "Union, intersection, difference and symmetric difference"]],
  },
  {
    id: "unicode", translationKey: "unicodeTools", category: "text", accepts: ["text"],
    seo: { title: "Unicode 字符检查器", description: "本地查看 Unicode 码点、UTF-8 字节、UTF-16 偏移、不可见字符及字素簇，支持 NFC、NFD、NFKC、NFKD 规范化。" },
    features: [["Unicode 码点", "Code points, UTF-8 bytes and UTF-16 offsets"], ["不可见字符", "Zero-width, bidi controls, whitespace and combining marks"], ["Unicode 规范化", "NFC NFD NFKC NFKD normalization"]],
  },
  {
    id: "base-converter",
    translationKey: "baseConverter",
    category: "developer",
    seo: {
      title: "进制转换器",
      description: "在线进制转换工具，支持二进制、八进制、十进制、十六进制及 2-64 任意进制互转，BigInt 大数精确计算。",
    },
    keywords: ["进制", "二进制", "十进制", "binary", "radix"],
    features: [
      ["二进制", "Base 2 conversion"],
      ["十六进制", "Base 16 conversion"],
      ["Base58 / Base62", "扩展进制转换"],
      ["任意进制", "Base 2 至 Base 64"],
    ],
  },
  {
    id: "bmi",
    translationKey: "bmi",
    category: "life",
    seo: {
      title: "BMI 计算器",
      description: "在线 BMI 身体质量指数计算器，输入身高体重即可计算 BMI 并查看健康范围参考。",
    },
    features: [
      ["BMI", "Body mass index"],
      ["身体质量指数", "身高与体重计算"],
    ],
  },
  {
    id: "case-converter",
    translationKey: "caseConverter",
    category: "text", accepts: ["text"],
    seo: {
      title: "大小写转换",
      description: "在线文本大小写转换工具，支持大写、小写、标题格式、camelCase、snake_case、kebab-case 等命名风格互转。",
    },
    keywords: ["大小写", "驼峰", "camelcase", "snake case", "kebab case"],
    features: [
      ["大小写转换", "Uppercase and lowercase"],
      ["camelCase", "Camel and Pascal case"],
      ["snake_case", "Snake and kebab case"],
    ],
  },
  {
    id: "certificate",
    translationKey: "certificateTools",
    category: "security", accepts: ["text", "file"],
    seo: {
      title: "证书解析",
      description: "在线 X.509 证书解析工具，支持 PEM、CSR、JWK/JWKS，查看签名算法、有效期与公钥信息。",
    },
    features: [
      ["X.509 证书", "Inspect certificate"],
      ["PEM / CSR", "Certificate signing request"],
      ["JWK / JWKS", "JSON web keys"],
    ],
  },
  {
    id: "classic-cipher",
    translationKey: "classicCipher",
    category: "security",
    seo: {
      title: "古典密码",
      description: "把内容变成暗号，也能还原",
    },
    features: [
      ["凯撒密码", "Caesar cipher"],
      ["维吉尼亚密码", "Vigenère cipher"],
      ["摩斯密码", "Morse code"],
    ],
  },
  {
    id: "color",
    translationKey: "color",
    category: "life",
    accepts: ["text"],
    seo: {
      title: "颜色转换器",
      description: "在线颜色格式转换工具，HEX、RGB、HSL、CMYK 互转，附取色器与最近使用调色板。",
    },
    keywords: ["颜色", "rgb", "hsl", "取色"],
    features: [
      ["HEX", "HEX 颜色"],
      ["RGB", "RGB / RGBA"],
      ["HSL", "HSL / HSLA"],
      ["CMYK", "CMYK 色彩转换"],
      ["取色器", "颜色选择与转换"],
    ],
  },
  {
    id: "color-palette-wcag",
    translationKey: "colorPaletteWcag",
    category: "developer",
    accepts: ["text"],
    seo: {
      title: "无障碍色彩对比度与 OKLCH 设计色阶生成器",
      description:
        "本地精确校验 WCAG 2.1 四档对比度与半透明 Alpha 合成、在 OKLCH 空间一键微调达标、模拟红/绿/蓝/全色盲视觉，并生成感知均匀的 50–950 色阶与 Tailwind v4/v3、CSS 变量、Design Tokens JSON 与 SVG 色卡。",
    },
    keywords: [
      "wcag",
      "contrast",
      "oklch",
      "palette",
      "color scale",
      "对比度",
      "无障碍",
      "色阶",
      "色盲模拟",
      "cvd",
      "tailwind colors",
      "design tokens",
      "a11y",
    ],
    features: [
      [
        "WCAG 2.1 对比度与 Alpha 合成",
        "Check AA/AAA contrast ratios with translucent alpha compositing and live UI component preview",
        "contrast",
      ],
      [
        "OKLCH 一键微调达标与色觉模拟",
        "Auto-fix contrast via OKLCH binary search and simulate protanopia, deuteranopia, tritanopia & achromatopsia",
        "cvd",
      ],
      [
        "OKLCH 50–950 色阶与 Token 导出",
        "Generate perceptually uniform 50–950 scales with accessible pairings matrix and Tailwind v4/v3, CSS, JSON & SVG export",
        "palette",
      ],
    ],
  },
  {
    id: "compression",
    translationKey: "compression",
    category: "developer", accepts: ["text", "file"],
    seo: {
      title: "压缩解压",
      description: "在线数据压缩解压工具，支持 GZip、Zlib、Deflate、Brotli 与 ZIP 归档，本地处理不上传。",
    },
    keywords: ["zip", "gzip", "unzip", "解压", "压缩包", "brotli"],
    features: [
      ["GZip", "GZip compress and decompress"],
      ["Zlib / Deflate", "Zlib and Deflate"],
      ["Brotli", "Brotli compression"],
      ["ZIP 目录", "Browse ZIP folders and preview individual files"],
      ["选择性提取", "Extract selected files, verify CRC32 and download binary results"],
      ["多文件打包", "Create ZIP archives from files and folders"],
    ],
  },
  {
    id: "crontab",
    translationKey: "crontab",
    category: "developer",
    seo: {
      title: "Cron 表达式",
      description: "在线 Crontab 表达式生成与解析工具，可视化编辑并预览下次执行时间。",
    },
    features: [
      ["Cron 表达式", "Cron expression generator"],
      ["执行时间", "Next runs and schedule"],
      ["定时任务", "Linux / Unix crontab"],
    ],
  },
  {
    id: "crypto",
    translationKey: "crypto",
    category: "security",
    seo: {
      title: "加密解密",
      description: "在线 AES、DES、3DES、RC4、Rabbit 加密解密工具，支持自定义密钥、IV 与输出格式，本地计算。",
    },
    keywords: ["加密", "解密", "aes", "des", "encrypt", "decrypt"],
    features: [
      ["AES", "AES 加密与解密"],
      ["DES / 3DES", "DES 与 Triple DES"],
      ["RC4 / Rabbit", "流加密算法"],
      ["加密解密", "密钥、IV 与输出格式"],
    ],
  },
  {
    id: "css-visual-generator",
    translationKey: "cssVisualGenerator",
    category: "developer",
    accepts: ["text"],
    seo: {
      title: "现代 CSS 拟真阴影·毛玻璃与 SVG 噪点背景生成器",
      description:
        "可视化调节贝塞尔曲线多层拟真阴影、backdrop-filter 毛玻璃拟态、消除灰区断层的 in oklch 多色标渐变，以及确定性参数化 SVG 流体光斑 / 有机波浪 / 几何网格 / feTurbulence 分形噪点背景，一键导出纯净 CSS、Tailwind 与内联 SVG。",
    },
    keywords: [
      "css", "box-shadow", "layered shadow", "smooth shadow", "多层阴影", "拟真阴影",
      "glassmorphism", "毛玻璃", "backdrop-filter", "oklch", "oklab", "渐变", "gradient",
      "svg背景", "mesh", "wave", "grid", "noise", "feTurbulence", "噪点", "tailwind", "fffuel",
    ],
    features: [
      [
        "拟真多层平滑阴影",
        "Generate 2–10 layered box-shadows with independent Bezier easing curves, light angle & Tailwind output",
        "shadow",
      ],
      [
        "毛玻璃拟态 (Glassmorphism)",
        "Configure backdrop-filter blur/saturate, frosted tint, specular highlights, noise & -webkit compat CSS",
        "glass",
      ],
      [
        "现代 in oklch 多色标渐变",
        "Compare in oklch / oklab / srgb to eliminate gray dead zones with modern CSS Color 4 & legacy fallbacks",
        "gradient",
      ],
      [
        "参数化 SVG 流体 / 网格 / 噪点背景",
        "Deterministic Mulberry32 SVG mesh blobs, waves, grids & feTurbulence grain with Data URI & SVG export",
        "svg-bg",
      ],
    ],
  },
  {
    id: "csv",
    translationKey: "csvTools",
    category: "developer", accepts: ["text"],
    seo: {
      title: "CSV / JSONL 日志工具",
      description: "浏览器本地 CSV、TSV、JSONL 日志处理，支持筛选、排序、分组计数、错误行定位、结果导出及 JSON 互转。",
    },
    keywords: ["表格", "jsonl"],
    features: [
      ["CSV / TSV", "Delimited table data"],
      ["JSONL / NDJSON", "逐行 JSON 日志"],
      ["筛选 / 分组", "Filter, sort, select columns and count groups"],
      ["CSV / JSON", "Convert CSV and JSON"],
      ["分隔符", "Comma, tab and custom delimiter"],
    ],
  },
  {
    id: "currency",
    translationKey: "currency",
    category: "life",
    seo: {
      title: "汇率换算",
      description: "在线汇率换算工具，支持 27 种常用货币实时汇率查询与批量换算。",
    },
    keywords: ["汇率", "exchange rate", "换算"],
    features: [
      ["汇率换算", "Convert between currencies"],
      ["实时汇率", "Live exchange rates"],
      ["多币种", "Convert to several currencies at once"],
    ],
  },
  {
    id: "curl-converter",
    translationKey: "curlConverter",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "cURL 多语言请求代码转换器",
      description:
        "浏览器本地将 cURL (POSIX Bash / Windows CMD) 命令转换为 JavaScript fetch、TypeScript、Axios、Python requests/httpx、Go、Rust、Java、C#、PHP、Ruby 与 Raw HTTP/HTTPie 代码，支持原生 JSON 结构与敏感凭据脱敏。",
    },
    keywords: [
      "curl",
      "curlconverter",
      "curl转代码",
      "fetch",
      "axios",
      "requests",
      "httpx",
      "reqwest",
      "httpclient",
      "httpie",
      "postman",
      "bash",
      "cmd",
    ],
    features: [
      ["cURL 转 12 种语言", "Convert cURL to JS/TS fetch, Axios, Python, Go, Rust, Java, C#, PHP, Ruby, HTTPie"],
      ["Bash / CMD 双语法解析", "POSIX quotes, ANSI-C $'...', Windows CMD ^ escapes and multipart/JSON flags"],
      ["敏感凭据脱敏", "Mask Authorization, Cookie, API keys and Basic Auth into env var placeholders"],
      ["请求结构化拆解", "Inspect method, URL, query params, headers, cookies, body and warnings"],
    ],
  },
  {
    id: "data-detector",
    translationKey: "dataDetector",
    category: "developer", accepts: ["text"],
    seo: {
      title: "数据识别",
      description: "在线智能数据格式识别工具，自动检测 JSON、JWT、Base64、时间戳、UUID 等常见格式。",
    },
    features: [
      ["智能识别", "Detect data format"],
      ["JSON / JWT / Base64", "常见数据类型检测"],
      ["时间戳 / UUID", "Timestamp and identifier detection"],
    ],
  },
  {
    id: "device",
    translationKey: "device",
    category: "life",
    seo: {
      title: "设备信息",
      description: "在线查看浏览器与设备信息，包括 User Agent、屏幕分辨率、WebGL 指纹与网络地址。",
    },
    keywords: ["浏览器", "user agent", "ua", "指纹", "ip 地址"],
    features: [
      ["设备指纹", "Browser and device fingerprint"],
      ["User Agent", "浏览器与系统识别"],
      ["屏幕信息", "Screen, viewport and pixel ratio"],
      ["WebGL", "GPU 与渲染器信息"],
    ],
  },
  {
    id: "diff",
    translationKey: "diff",
    category: "text",
    seo: {
      title: "文本与结构化数据对比",
      description: "对照两份内容，标出增加、删除和改动",
    },
    keywords: ["对比", "比较", "compare", "差异"],
    features: [
      ["文本对比", "Compare two texts"],
      ["差异高亮", "Added, removed and changed lines"],
      ["JSON / YAML 结构化比较", "Structured JSON / YAML diff, ignored paths, arrays matched by id"],
    ],
  },
  {
    id: "docker-converter",
    translationKey: "dockerConverter",
    category: "developer",
    seo: {
      title: "Docker 命令转换",
      description: "在线 docker run 命令与 docker-compose.yml 互转工具，自动解析端口、卷与环境变量。",
    },
    features: [
      ["Docker Run", "解析 docker run 命令"],
      ["Docker Compose", "生成 docker-compose.yml"],
      ["容器参数", "端口、卷、环境变量"],
    ],
  },
  {
    id: "encoding",
    translationKey: "encoding",
    category: "developer", accepts: ["text"],
    seo: {
      title: "编码转换",
      description: "在线编码解码工具，支持 Base64、URL、Unicode、HTML 实体、Hex、Base58、Punycode 等 16+ 格式。",
    },
    keywords: ["编码", "解码", "base64", "urlencode"],
    features: [
      ["Base64", "Base64 编码与解码"],
      ["URL 编码", "Percent encode / decode"],
      ["Unicode", "Unicode 转义与文本"],
      ["HTML 实体", "HTML entity encode / decode"],
      ["十六进制", "Hex 与文本互转"],
    ],
  },
  {
    id: "exif-viewer",
    translationKey: "exifViewer",
    category: "image", accepts: ["image"],
    seo: {
      title: "EXIF 查看器",
      description: "在线图片 EXIF 元数据查看工具，读取相机型号、拍摄参数与 GPS 位置信息，本地解析不上传。",
    },
    features: [
      ["EXIF", "图片元数据"],
      ["相机信息", "Camera and lens metadata"],
      ["GPS", "照片定位信息"],
    ],
  },
  {
    id: "hash",
    translationKey: "hash",
    category: "security", accepts: ["text", "file"],
    seo: {
      title: "哈希计算",
      description: "在线哈希计算工具，支持 MD5、SHA-1、SHA-2、SHA-3、BLAKE2、BLAKE3、xxHash、SM3、CRC32，支持文本与大文件。",
    },
    keywords: ["哈希", "散列", "摘要", "校验和", "checksum", "md5", "sha1", "sha256", "sha512", "blake3", "xxhash", "xxhash64", "xxhash3", "xxh64", "xxh3", "crc32"],
    features: [
      ["MD5", "MD5 摘要与校验"],
      ["SHA-1", "SHA1 哈希"],
      ["SHA-2", "SHA-224 / SHA-256 / SHA-384 / SHA-512", "sha2"],
      ["SHA-3", "SHA3 与 Keccak", "sha3"],
      ["BLAKE3", "BLAKE3 高性能密码学哈希", "blake3"],
      ["xxHash64 / xxHash3", "xxHash32 / xxHash64 / xxHash3 / xxHash128 极速校验", "xxhash64"],
      ["CRC32", "CRC32 校验和"],
    ],
  },
  {
    id: "hex-binary",
    translationKey: "hexBinaryTools",
    category: "developer", accepts: ["text", "file"],
    seo: {
      title: "Hex 查看器",
      description: "在线十六进制查看与转换工具，Hex Dump、文件签名识别与二进制/Base64 互转。",
    },
    features: [
      ["Hex Dump", "十六进制查看器"],
      ["文件头", "Magic bytes and file signatures"],
      ["二进制 / Base64", "Binary data conversion"],
    ],
  },
  {
    id: "hmac",
    translationKey: "hmac",
    category: "security",
    seo: {
      title: "HMAC 计算",
      description: "在线 HMAC 消息认证码计算与验证工具，支持 SHA-256、SHA-512 等算法与多种密钥格式。",
    },
    features: [
      ["HMAC", "带密钥的消息认证码"],
      ["HMAC-SHA256", "SHA-256 HMAC"],
      ["HMAC-SHA512", "SHA-512 HMAC"],
      ["HMAC 验证", "验证签名是否匹配"],
    ],
  },
  {
    id: "http-tester",
    translationKey: "httpTester",
    category: "network",
    seo: {
      title: "HTTP 测试",
      description: "在线 HTTP 接口测试工具，支持 GET/POST 等方法、自定义请求头、FormData 与 cURL 导入导出。",
    },
    keywords: ["api", "curl", "postman", "请求", "接口"],
    features: [
      ["HTTP 请求", "GET / POST / PUT / DELETE"],
      ["请求头", "Headers and authentication"],
      ["环境变量", "Template variables in URL and body"],
      ["cURL", "Import and export cURL"],
      ["响应分析", "Status, headers and timing"],
    ],
  },
  {
    id: "id-toolkit",
    translationKey: "idToolkit",
    category: "security",
    accepts: ["text"],
    seo: {
      title: "现代分布式 ID 全家桶与时间戳反解器",
      description:
        "浏览器本地批量生成 UUID v7/v6/v4/v3/v5、单调递增 ULID、无模偏差 NanoID 与严格 BigInt 64 位 Snowflake 雪花 ID，并反解内嵌时间戳、位段结构与 UUID v1 ⇄ v6 无损互转。",
    },
    keywords: [
      "uuid", "uuid v7", "uuid v6", "uuid v5", "uuid v3", "rfc 9562",
      "ulid", "nanoid", "snowflake", "雪花算法", "雪花id", "分布式id",
      "唯一id", "时间戳反解", "id parser", "id decoder", "id toolkit",
    ],
    features: [
      ["UUID v7 / v6 / v3 / v5", "RFC 9562 time-ordered UUID v7/v6 and deterministic namespace v3/v5", "uuid-v7"],
      ["ULID (单调递增)", "26-char Crockford Base32 ULID with monotonic same-ms ordering", "ulid"],
      ["NanoID (无偏采样)", "Unbiased rejection-sampled NanoID with custom alphabet & entropy estimator", "nanoid"],
      ["Snowflake 64 位雪花 ID", "Strict BigInt 64-bit Snowflake generator with Twitter/Discord/custom epochs", "snowflake"],
      ["ID 解析与时间戳反解", "Auto-detect UUID/ULID/Snowflake, decode timestamps & convert UUID v1 <-> v6", "inspect"],
    ],
  },
  {
    id: "image-compress",
    translationKey: "imageCompress",
    category: "image", accepts: ["image"],
    seo: {
      title: "图片压缩",
      description: "在线图片压缩工具，支持 JPEG、WebP 质量调节与批量压缩，本地处理不上传。",
    },
    keywords: ["压缩图片", "图片瘦身"],
    features: [
      ["图片压缩", "Reduce image file size"],
      ["压缩质量", "JPEG / WebP quality"],
      ["批量压缩", "Compress multiple images"],
    ],
  },
  {
    id: "image-convert",
    translationKey: "imageConvert",
    category: "image", accepts: ["image"],
    seo: {
      title: "图片格式转换",
      description: "在线图片格式转换工具，PNG、JPEG、WebP 批量互转并可调整尺寸，本地处理不上传。",
    },
    features: [
      ["图片格式转换", "PNG、JPEG、WebP、AVIF"],
      ["批量转换", "Batch image conversion"],
      ["调整尺寸", "Resize images"],
    ],
  },
  {
    id: "image-coordinates",
    translationKey: "imageCoordinates",
    category: "image", accepts: ["image"],
    seo: {
      title: "图片坐标",
      description: "在线图片坐标拾取工具，点击获取像素坐标与百分比位置，适合标注与前端定位。",
    },
    features: [
      ["坐标拾取", "Pick pixel coordinates"],
      ["百分比坐标", "Percent, permille and permyriad"],
    ],
  },
  {
    id: "image-editor",
    translationKey: "imageEditor",
    category: "image", accepts: ["image"],
    seo: {
      title: "图片编辑",
      description: "在线图片编辑工具，支持裁剪、旋转、翻转与亮度、对比度、饱和度调节，本地处理。",
    },
    features: [
      ["图片裁剪", "Crop image"],
      ["旋转翻转", "Rotate, flip and mirror"],
      ["滤镜", "Brightness, contrast and saturation"],
    ],
  },
  {
    id: "image-to-base64",
    translationKey: "imageToBase64",
    category: "image", accepts: ["image"],
    seo: {
      title: "图片转 Base64",
      description: "在线图片转 Base64 编码工具，生成 Data URL 便于内嵌网页与样式表，本地转换。",
    },
    keywords: ["data url", "dataurl"],
    features: [
      ["图片转 Base64", "Image to Base64"],
      ["Data URL", "生成可嵌入的数据 URL"],
    ],
  },
  {
    id: "jce",
    translationKey: "jce",
    category: "developer",
    seo: {
      title: "JCE 解析",
      description: "在线 JCE/Tars 二进制协议解析与编码工具，支持腾讯 Tars 数据结构查看。",
    },
    features: [
      ["JCE 解析", "Decode JCE / Tars binary"],
      ["JCE 编码", "Encode JCE / Tars data"],
      ["腾讯 Tars", "Binary protocol"],
    ],
  },
  {
    id: "json",
    translationKey: "json",
    category: "developer", accepts: ["text"],
    seo: {
      title: "JSON 工具",
      description: "在线 JSON 格式化、压缩、校验与转换工具，支持 YAML 互转、Unicode 转义与树形视图。",
    },
    keywords: ["格式化", "format", "美化", "pretty", "yaml"],
    features: [
      ["JSON 格式化", "Format and pretty print JSON", "format"],
      ["JSON 压缩", "Minify JSON", "minify"],
      ["JSON 校验", "Validate and repair JSON"],
      ["JSON / YAML", "JSON 与 YAML 互转"],
      ["转义", "Escape / unescape Unicode 与字符串"],
    ],
  },
  {
    id: "json-graph",
    translationKey: "jsonGraph",
    category: "developer", accepts: ["text", "file"],
    seo: {
      title: "JSON / YAML / XML 交互式拓扑关系图",
      description: "在线将 JSON、YAML 或 XML 数据转为类 JSON Crack 交互式拓扑关系图，支持左右/上下自动布局、节点搜索高亮、子树折叠、标准 JSONPath 与 RFC 6901 JSON Pointer 复制及高清 SVG / PNG 导出。",
    },
    keywords: [
      "json crack", "jsoncrack", "json图谱", "json可视化", "拓扑图", "关系图",
      "yaml图", "xml图", "jsonpath", "json pointer", "graph", "visualize", "tree graph",
    ],
    features: [
      ["JSON / YAML / XML 拓扑图", "Interactive node-link graph visualization like JSON Crack with LR/TB layout"],
      ["节点搜索与子树折叠", "Search keys, values, or paths with focus navigation and on-demand branch folding"],
      ["JSONPath / Pointer 与导出", "Copy standard JSONPath & RFC 6901 JSON Pointer, export crisp SVG & 2x PNG"],
    ],
  },
  {
    id: "json-schema",
    translationKey: "jsonSchemaTools",
    category: "developer", accepts: ["text"],
    seo: {
      title: "JSON Schema 校验",
      description: "在线 JSON Schema 校验工具，按 Schema 验证数据并支持从 JSON 推导 Schema。",
    },
    features: [
      ["JSON Schema 校验", "Validate JSON with schema"],
      ["推导 Schema", "Infer schema from JSON"],
    ],
  },
  {
    id: "json-to-types",
    translationKey: "jsonToTypes",
    category: "developer", accepts: ["text", "file"],
    seo: {
      title: "JSON / Schema 转多语言类型与 Zod 生成器",
      description: "在线将单份 JSON、多样本接口响应或 JSON Schema（含 $defs/$ref）本地转为 TypeScript、Zod、Go struct、Rust serde、Python Pydantic/TypedDict 及 Java record / Kotlin data class 强类型代码。",
    },
    keywords: [
      "json to ts", "json2ts", "quicktype", "transform", "zod", "typescript",
      "go struct", "rust serde", "pydantic", "typeddict", "java record", "kotlin data class",
      "类型生成", "代码生成", "json转类型", "json schema转代码",
    ],
    features: [
      ["多样本 JSON 联合推导", "Infer optional & nullable fields across multiple JSON / JSONL samples"],
      ["JSON Schema 解析 ($defs/$ref)", "Convert Draft-07 & 2020-12 JSON Schema with cycle-safe local $ref resolution"],
      ["6 大语言强类型与 Zod", "Generate TypeScript, Zod z.infer, Go struct, Rust serde, Python Pydantic/TypedDict, Java record & Kotlin data class"],
    ],
  },
  {
    id: "jwt",
    translationKey: "jwt",
    category: "security", accepts: ["text"],
    seo: {
      title: "JWT 解析",
      description: "在线 JWT 解析工具，解码 Header 与 Payload，检查签名算法与过期时间。",
    },
    keywords: ["token", "bearer"],
    features: [
      ["JWT 解析", "Decode header and payload"],
      ["JWT 验证", "Token signature and claims"],
    ],
  },
  {
    id: "jwt-cert-studio",
    translationKey: "jwtCertStudio",
    category: "security",
    accepts: ["text", "file"],
    seo: {
      title: "JWT 签发验签与 X.509 自签名证书 / CSR 工坊",
      description:
        "浏览器本地基于 Web Crypto 与 @peculiar/x509 生成 RSA / ECDSA / Ed25519 密钥对、PKCS#8/SPKI/JWK/JWKS 互转与 RFC 7638 Thumbprint、签发含 SAN 的 X.509 自签名证书与 CSR，并支持 HS/RS/PS/ES/EdDSA JWT 签发与验签。",
    },
    keywords: [
      "jwt sign",
      "jwt verify",
      "jwt 签发",
      "jwt 验签",
      "x509",
      "self-signed cert",
      "自签名证书",
      "csr",
      "pkcs10",
      "pkcs8",
      "spki",
      "jwk",
      "jwks",
      "rfc7638",
      "ed25519",
      "san",
    ],
    features: [
      [
        "密钥对生成与 JWK / PEM 互转",
        "Generate RSA (2048/4096), ECDSA (P-256/P-384), and Ed25519 keys; convert PKCS#8, SPKI, JWK, JWKS with RFC 7638 thumbprints",
        "keypair",
      ],
      [
        "X.509 自签名证书与 PKCS#10 CSR",
        "Issue local HTTPS self-signed X.509 certificates and CSRs with DNS/IPv4/IPv6 SANs, BasicConstraints, KeyUsage, and EKU",
        "cert",
      ],
      [
        "JWT 签名签发与公私钥验签",
        "Sign and verify HS256/384/512, RS256/384/512, PS256/384/512, ES256/384, and EdDSA tokens with JWKS kid & X.509 cert extraction",
        "jwt-verify",
      ],
    ],
  },
  {
    id: "doc-markdown-converter",
    translationKey: "docMarkdownConverter",
    category: "text",
    accepts: ["text", "file"],
    seo: {
      title: "Word (.docx) / 富文本 ↔ Markdown 双向转换器",
      description:
        "浏览器本地离线将 Word (.docx) 转为标准 GFM Markdown 与干净 HTML，并无损提取全部内嵌原图打包 ZIP；支持粘贴飞书 / Notion / 公众号富文本清洗转 Markdown，以及将 Markdown 排版生成规范的 Word (.docx) 文档。",
    },
    keywords: [
      "docx",
      "word",
      "markdown",
      "word2md",
      "word转markdown",
      "docx转markdown",
      "markdown转word",
      "markdown转docx",
      "md转word",
      "富文本转markdown",
      "html转markdown",
      "turndown",
      "mammoth",
      "飞书转markdown",
      "公众号转markdown",
      "word提取图片",
      "obsidian",
    ],
    features: [
      [
        "Word (.docx) 转 Markdown 与原图提取",
        "Convert .docx to GFM Markdown and sanitized HTML with lossless embedded image extraction and ZIP export",
        "docx-to-md",
      ],
      [
        "富文本 / HTML 清洗转 Markdown",
        "Paste Feishu, Notion, WeChat, or web rich HTML to strip XSS & inline styles into clean GFM Markdown",
        "html-to-md",
      ],
      [
        "Markdown 排版导出 Word (.docx)",
        "Generate formatted .docx from GFM Markdown with headings, tables, nested lists, task lists, quotes, code blocks, and page numbers",
        "md-to-docx",
      ],
    ],
  },
  {
    id: "markdown",
    translationKey: "markdownTools",
    category: "text", accepts: ["text"],
    seo: {
      title: "Markdown 工具",
      description: "在线 Markdown 编辑预览工具，支持实时渲染、HTML 互转与目录生成。",
    },
    keywords: ["md"],
    features: [
      ["Markdown 预览", "Render Markdown"],
      ["Markdown / HTML", "Convert Markdown and HTML"],
      ["目录", "Table of contents"],
    ],
  },
  {
    id: "meme-splitter",
    translationKey: "memeSplitter",
    category: "image", accepts: ["image"],
    seo: {
      title: "表情包切图",
      description: "在线九宫格切图工具，自动检测分隔线并切分表情包图片，支持打包下载。",
    },
    features: [
      ["表情包切图", "Split image grids"],
      ["九宫格", "Detect and slice grid images"],
    ],
  },
  {
    id: "mermaid-latex-studio",
    translationKey: "mermaidLatexStudio",
    category: "text",
    accepts: ["text", "file"],
    seo: {
      title: "Mermaid 图表与 LaTeX 数学公式工作台",
      description:
        "浏览器纯本地实时渲染 Mermaid 流程图、时序图、类图、状态图、ER 图、甘特图与 KaTeX 数学公式，支持快捷符号插入、一键复制 Microsoft Word 可编辑 MathML、导出无损 SVG 及 2x/3x/4x 高清 PNG。",
    },
    keywords: [
      "mermaid",
      "latex",
      "katex",
      "mathml",
      "流程图",
      "时序图",
      "类图",
      "状态图",
      "er图",
      "甘特图",
      "数学公式",
      "公式编辑器",
      "word公式",
      "diagram",
      "flowchart",
      "sequence",
      "equation",
    ],
    features: [
      [
        "Mermaid 图表实时渲染与导出",
        "Live Mermaid flowchart, sequence, class, state, ER, Gantt rendering with strict sandbox, SVG and 2x/3x/4x PNG export",
        "mermaid",
      ],
      [
        "LaTeX 公式渲染与 Word MathML",
        "Real-time KaTeX math preview, quick symbol bar, Word/Pages editable MathML copy, and SVG/PNG export",
        "latex",
      ],
    ],
  },
  {
    id: "office-viewer",
    translationKey: "officeViewer",
    category: "text",
    seo: {
      title: "Office 预览",
      description: "在线 Office 文档预览工具，支持 Word、Excel、PowerPoint（DOCX/XLSX/PPTX）本地查看。",
    },
    features: [
      ["Office 预览", "Word、Excel、PowerPoint"],
      ["文档查看", "DOCX、XLSX、PPTX"],
    ],
  },
  {
    id: "password-generator",
    translationKey: "passwordGenerator",
    category: "security",
    seo: {
      title: "密码生成器",
      description: "在线安全密码生成器，自定义长度与字符集，支持口令短语与强度评估。",
    },
    keywords: ["password", "随机密码", "密码"],
    features: [
      ["密码生成", "Secure random password"],
      ["口令短语", "Readable passphrase", "passphrase"],
      ["密码强度", "Entropy and strength"],
    ],
  },
  {
    id: "password-hash",
    translationKey: "passwordHash",
    category: "security", accepts: ["text"],
    seo: {
      title: "口令慢哈希与密钥派生",
      description: "浏览器本地离线生成与验密 Argon2id、Bcrypt ($2a$/$2b$)、Scrypt、PBKDF2 与 HKDF，拆解 PHC 哈希参数并实测本地耗时。",
    },
    keywords: ["argon2", "argon2id", "argon2i", "argon2d", "bcrypt", "scrypt", "pbkdf2", "hkdf", "kdf", "phc", "慢哈希", "口令哈希", "密钥派生", "验密"],
    features: [
      ["Argon2id / Argon2", "Argon2id / Argon2i / Argon2d PHC 生成与验密", "argon2id"],
      ["Bcrypt ($2a$ / $2b$)", "Bcrypt 慢哈希生成与 $2a$/$2b$/$2y$ 校验", "bcrypt"],
      ["Scrypt / PBKDF2", "Scrypt 与 PBKDF2 (SHA-256 / SHA-512) 密钥派生", "scrypt"],
      ["HKDF", "RFC 5869 HKDF-SHA256 / SHA-512 密钥扩展", "hkdf"],
      ["哈希参数拆解与验密", "解析 PHC / Bcrypt 编码串并离线验证口令", "verify"],
    ],
  },
  {
    id: "protobuf",
    translationKey: "protobuf",
    category: "developer",
    seo: {
      title: "Protobuf 解析",
      description: "在线 Protobuf 编解码工具，支持无 Schema 解码、.proto 解析与 JSON 互转。",
    },
    features: [
      ["Protobuf 解码", "Decode binary Protobuf"],
      ["Protobuf 编码", "Encode JSON to Protobuf"],
      ["Proto Schema", ".proto schema parsing"],
    ],
  },
  {
    id: "barcode-generator",
    translationKey: "barcodeGenerator",
    category: "image",
    accepts: ["text", "file"],
    seo: {
      title: "一维条形码与工业条码批量生成器",
      description:
        "浏览器本地生成 CODE128、EAN-13、ISBN-13、EAN-8、UPC-A/E、CODE39、ITF-14、MSI、Pharmacode、Codabar 等 15 种工业与零售一维条码，支持 GS1 校验位自动补算与错位纠偏、扫码对比度合规检测、SVG / 1x–4x 高清 PNG、CSV 批量 ZIP 打包与 A4 标签网格排版打印。",
    },
    keywords: [
      "条形码", "条码", "一维码", "barcode", "code128", "ean13", "ean-13", "isbn", "isbn-13",
      "ean8", "upc", "upca", "upce", "code39", "itf14", "itf-14", "msi", "pharmacode", "codabar",
      "批量条码", "条码打印", "a4标签", "校验位", "gtin", "barcode generator",
    ],
    features: [
      ["15 种一维条码与校验位", "CODE128 (Auto/A/B/C), EAN-13, ISBN-13, EAN-8, UPC-A/E, CODE39, ITF-14, ITF, MSI, Pharmacode & Codabar with GS1 check digits", "single"],
      ["扫码对比度与静区合规", "WCAG luminance contrast check, inverted bar/background scanner risk alerts, quiet zone hints, SVG & 1x-4x PNG export", "compliance"],
      ["CSV 批量 ZIP 与 A4 打印", "Batch parse up to 500 lines or CSV with formula-safe manifest.csv ZIP export and 2/3/4-column A4 printable label sheets", "batch"],
    ],
  },
  {
    id: "qrcode",
    translationKey: "qrcode",
    category: "image", accepts: ["text"],
    seo: {
      title: "二维码生成",
      description: "把文字、网址等内容做成二维码",
    },
    keywords: ["qr", "qr code", "二维码生成"],
    features: [
      ["二维码生成", "QR code generator"],
      ["Wi-Fi 二维码", "Wi-Fi QR payload"],
      ["vCard", "联系人二维码"],
    ],
  },
  {
    id: "qrcode-decode",
    translationKey: "qrcodeDecoder",
    category: "image", accepts: ["image"],
    seo: {
      title: "二维码识别",
      description: "在线二维码识别工具，上传或粘贴图片即可解码内容，支持批量与增强识别。",
    },
    keywords: ["扫码", "识别二维码", "qr decode", "scan"],
    features: [
      ["二维码识别", "Decode QR code image"],
      ["扫码", "QR scanner and reader"],
    ],
  },
  {
    id: "regex",
    translationKey: "regex",
    category: "developer", accepts: ["text"],
    seo: {
      title: "正则测试",
      description: "在线正则表达式测试工具，实时高亮匹配、捕获分组与替换，附常用示例库。",
    },
    keywords: ["正则", "regexp", "regular expression"],
    features: [
      ["正则测试", "Regular expression tester"],
      ["匹配", "Find matches and capture groups"],
      ["替换", "Regex search and replace"],
      ["常用示例", "Email、URL、手机号等模式"],
    ],
  },
  {
    id: "sql",
    translationKey: "sqlTools",
    category: "developer", accepts: ["text"],
    seo: {
      title: "SQL 格式化",
      description: "在线 SQL 格式化与压缩工具，支持 MySQL、PostgreSQL、SQLite 等方言。",
    },
    features: [
      ["SQL 格式化", "MySQL、PostgreSQL、SQLite"],
      ["SQL 压缩", "Minify SQL"],
    ],
  },
  {
    id: "sql-data-sandbox",
    translationKey: "sqlDataSandbox",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "CSV / Excel / JSON 多表 SQL 关联查询沙盒",
      description:
        "浏览器本地将多份 CSV、TSV、Excel (.xlsx/.xls)、JSON 与 JSONL 自动建表入库到内存 SQLite（与只读检视 .sqlite 的 /tools/sqlite 互补联动），支持多表 JOIN、CTE、窗口函数、建表写入及导出 CSV、Excel、JSON、Markdown 与 .sqlite 数据库文件。",
    },
    keywords: [
      "sql", "sqlite", "sql沙盒", "多表join", "csv sql", "excel sql", "json sql",
      "内存数据库", "sql query", "join csv", "xlsx sql", "sql data sandbox",
    ],
    features: [
      [
        "多源建表入库 (CSV/Excel/JSON)",
        "Import multiple CSV, TSV, multi-sheet XLSX, JSON, and JSONL files with leading-zero and big-integer safe type inference",
        "import",
      ],
      [
        "读写内存 SQLite JOIN / 窗口函数",
        "Execute multi-table JOIN, CTE, window functions, CREATE/INSERT/UPDATE in a bounded Web Worker with timeout protection",
        "query",
      ],
      [
        "五向导出与 .sqlite 联动",
        "Export results to CSV (formula-safe), XLSX, JSON, Markdown, or full .sqlite database files compatible with /tools/sqlite",
        "export",
      ],
    ],
  },
  {
    id: "subnet",
    translationKey: "subnetTools",
    category: "network", accepts: ["text"],
    seo: {
      title: "子网计算",
      description: "在线 IP 子网计算器，支持 IPv4/IPv6 CIDR、掩码、网络地址与主机范围计算。",
    },
    keywords: ["cidr", "子网", "ip", "掩码", "netmask"],
    features: [
      ["CIDR", "IPv4 and IPv6 CIDR"],
      ["子网计算", "Network, broadcast and host range"],
      ["掩码", "Netmask and prefix"],
    ],
  },
  {
    id: "table-converter",
    translationKey: "tableConverter",
    category: "text",
    accepts: ["text", "file"],
    seo: {
      title: "多向表格转换与排版工作台",
      description:
        "浏览器本地粘贴 Excel / 飞书 / Notion 富文本表格或导入 .xlsx / CSV / TSV / Markdown / JSON，交互式编辑对齐并互转为 Markdown、LaTeX、SQL、HTML、CSV、JSON 与 Excel。",
    },
    keywords: [
      "表格转换",
      "markdown表格",
      "latex表格",
      "sql建表",
      "excel转markdown",
      "飞书表格",
      "notion表格",
      "html table",
      "table converter",
      "booktabs",
    ],
    features: [
      [
        "富文本 / 多源表格解析",
        "Paste Feishu, Notion, or Excel HTML tables, TSV, CSV, Markdown, JSON/JSONL, or upload .xlsx sheets",
        "import",
      ],
      [
        "交互式网格微调与对齐",
        "Edit cells inline, toggle header row, align columns, transpose, trim, remove blanks, and deduplicate",
        "edit",
      ],
      [
        "7 类工程表格互转导出",
        "Export CJK-aligned Markdown, LaTeX booktabs, MySQL/PostgreSQL/SQLite SQL, clean HTML, CSV, JSON, and XLSX",
        "export",
      ],
    ],
  },
  {
    id: "temperature-converter",
    translationKey: "temperatureConverter",
    category: "life",
    seo: {
      title: "温度换算",
      description: "在线温度单位换算工具，摄氏度、华氏度、开尔文及科学温标互转。",
    },
    keywords: ["温度", "摄氏", "华氏", "celsius", "fahrenheit"],
    features: [
      ["摄氏度", "Celsius °C"],
      ["华氏度", "Fahrenheit °F"],
      ["开尔文", "Kelvin K"],
      ["温度换算", "常用、科学与历史温标"],
    ],
  },
  {
    id: "text-stats",
    translationKey: "textStats",
    category: "text", accepts: ["text"],
    seo: {
      title: "字数统计",
      description: "在线字数统计工具，统计字符、单词、行数、句子与预计阅读时间。",
    },
    keywords: ["字数", "字符数", "word count", "统计"],
    features: [
      ["字数统计", "Characters, words and lines"],
      ["文本分析", "Sentences and reading time"],
    ],
  },
  {
    id: "time",
    translationKey: "time",
    category: "life", accepts: ["text"],
    seo: {
      title: "时间工具",
      description: "查各地时间、换算时间、计时和倒计时",
    },
    keywords: ["时间戳", "timestamp", "unix", "epoch", "时区", "timezone"],
    features: [
      ["时间戳转换", "Unix timestamp and date"],
      ["世界时钟", "World clock and time zones"],
      ["秒表", "Stopwatch"],
      ["倒计时", "Countdown timer"],
    ],
  },
  {
    id: "totp",
    translationKey: "totp",
    category: "security",
    seo: {
      title: "TOTP 验证码",
      description: "在线 TOTP 两步验证码生成器，兼容 Google Authenticator，支持导入 otpauth 链接。",
    },
    keywords: ["2fa", "otp", "mfa", "两步验证", "动态口令", "验证码", "authenticator"],
    features: [
      ["TOTP", "Time-based one-time password"],
      ["2FA", "Authenticator compatible code"],
      ["二维码导入", "Import otpauth QR code"],
    ],
  },
  {
    id: "uuid",
    translationKey: "uuid",
    category: "security",
    seo: {
      title: "UUID 生成器",
      description: "在线 UUID 生成器，支持 v1、v4、v7 与批量生成。",
    },
    keywords: ["guid"],
    features: [
      ["UUID v4", "Random UUID"],
      ["UUID v1 / v7", "Time based UUID"],
      ["批量 UUID", "Generate multiple identifiers"],
    ],
  },
  {
    id: "whois",
    translationKey: "whois",
    category: "network",
    seo: {
      title: "WHOIS 查询",
      description: "在线 WHOIS/RDAP 域名与 IP 查询工具，查看注册商、注册时间与 DNS 信息。",
    },
    keywords: ["域名", "rdap", "domain"],
    features: [
      ["WHOIS 查询", "Domain registration lookup"],
      ["域名信息", "Registrar, dates and nameservers"],
    ],
  },
  {
    id: "xml",
    translationKey: "xmlTools",
    category: "developer", accepts: ["text"],
    seo: {
      title: "XML 工具",
      description: "在线 XML 格式化、压缩、校验工具，支持 XPath 查询与 JSON 互转。",
    },
    features: [
      ["XML 格式化", "Format and minify XML"],
      ["XPath", "Query XML with XPath"],
      ["XML / JSON", "Convert XML and JSON"],
    ],
  },
  {
    id: "config-dotenv-converter",
    translationKey: "configDotenvConverter",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "多格式工程配置互转与 .env 脱敏 / K8s 清单生成",
      description:
        "浏览器本地实现 TOML、YAML、JSON、INI 与 Java Spring application.properties 五向互转（含 \\uXXXX 中文编解码与点号嵌套展开），支持 .env 保注释安全脱敏、双环境漏键对比及 Kubernetes ConfigMap / Secret 清单一键生成。",
    },
    keywords: [
      "toml",
      "yaml",
      "json",
      "ini",
      "properties",
      "application.properties",
      "spring",
      "dotenv",
      ".env",
      ".env.example",
      "env diff",
      "k8s",
      "kubernetes",
      "configmap",
      "secret",
      "配置转换",
      "环境变量脱敏",
      "漏键对比",
    ],
    features: [
      [
        "TOML / YAML / JSON / INI / .properties 互转",
        "5-way engineering config converter with Java \\uXXXX Unicode & dotted nesting",
        "converter",
      ],
      [
        ".env 保注释安全脱敏",
        "Generate .env.example preserving comments, redacting secrets & DB passwords",
        "env",
      ],
      [
        "双环境 .env 漏键对比",
        "Compare two .env files for missing, extra, empty and changed keys with masked preview",
        "env-diff",
      ],
      [
        "Kubernetes ConfigMap / Secret 生成",
        "Generate K8s ConfigMap, Base64/stringData Secret or auto-split multi-doc YAML",
        "k8s",
      ],
    ],
  },
  {
    id: "gm-crypto",
    translationKey: "gmCrypto",
    category: "security",
    accepts: ["text", "file"],
    seo: {
      title: "国密算法联调工具箱（SM2 / SM4）",
      description:
        "浏览器本地离线生成 SM2 密钥对与公钥压缩展开互转（04 未压缩 / 02·03 压缩 / 裸 X||Y），支持 SM2 跨语言加解密（C1C3C2 / C1C2C3 / 04 前缀开关 / ASN.1 DER）、SM2 数字签名验签（SM3+ZA / 自定义 userId）以及 SM4 对称加密（ECB / CBC / CTR / RFC 8998 GCM）。",
    },
    keywords: [
      "国密",
      "sm2",
      "sm4",
      "sm3",
      "gm",
      "gm/t",
      "c1c3c2",
      "c1c2c3",
      "bouncycastle",
      "gmsm",
      "asn.1",
      "sm4-gcm",
      "rfc 8998",
      "国密加解密",
      "国密签名",
      "公钥压缩",
      "gm crypto",
    ],
    features: [
      [
        "SM2 密钥对与公钥格式互转",
        "CSPRNG SM2 keypair generation, private-to-public derivation & 04/02·03/rawXY lossless conversion",
        "sm2-keypair",
      ],
      [
        "SM2 跨语言加解密",
        "SM2 encrypt & decrypt with C1C3C2/C1C2C3, optional 04 prefix, Hex/Base64 and ASN.1 DER",
        "sm2-cipher",
      ],
      [
        "SM2 数字签名与验签",
        "SM2 sign & verify with SM3+ZA preprocessing, custom userId, raw r||s and ASN.1 DER",
        "sm2-sign",
      ],
      [
        "SM4 对称加密（ECB/CBC/CTR/GCM）",
        "SM4 block cipher supporting ECB, CBC, CTR and RFC 8998 GCM authenticated encryption with AAD",
        "sm4",
      ],
    ],
  },
  {
    id: "cjk-text-polisher",
    translationKey: "cjkTextPolisher",
    category: "text",
    accepts: ["text", "file"],
    seo: {
      title: "中英文混排规范化与 PDF 断行清洗器",
      description:
        "纯本地 AST 保护态中英文排版与 PDF/OCR 断行清洗工具：自动补齐盘古之白中英数空格、上下文感知修正中文标点与引号、严格保护 Markdown 代码块/LaTeX/URL 不误伤，并支持逐处 Diff 高亮对比。",
    },
    keywords: [
      "盘古之白",
      "pangu",
      "autocorrect",
      "中英文混排",
      "中英文空格",
      "排版规范化",
      "标点修正",
      "pdf断行",
      "ocr清洗",
      "去换行",
      "硬回车",
      "cjk",
      "polisher",
      "markdown",
      "typography",
    ],
    features: [
      [
        "盘古之白中英文混排规范化",
        "Pangu CJK-Latin spacing, smart punctuation & Markdown/code/LaTeX AST protection",
        "polish",
      ],
      [
        "PDF / OCR 伪硬回车缝合清洗",
        "Reflow broken PDF/OCR line breaks & rejoin English hyphenated words while preserving structure",
        "pdf-unwrap",
      ],
      [
        "逐处变更 Diff 高亮与规则统计",
        "Inspect character-level diffs and rule hit stats for every typography fix",
        "diff",
      ],
    ],
  },
  {
    id: "audio-studio",
    translationKey: "audioStudio",
    category: "life",
    accepts: ["file"],
    seo: {
      title: "音频波形裁剪、格式转换与 FFT 频谱鉴真工具",
      description:
        "纯浏览器本地解码处理音频（零上传、不申请麦克风权限）：WaveSurfer 可视化波形选区裁剪、淡入淡出与峰值归一化、声学体检与 WAV/M4A/WebM/FLAC 重采样转换，以及 Radix-2 FFT 高对比度频谱图与假无损高频截断鉴真。",
    },
    keywords: [
      "音频剪辑",
      "音频裁剪",
      "波形裁剪",
      "音频格式转换",
      "音频转码",
      "假无损鉴真",
      "频谱图",
      "fft",
      "spek",
      "wav",
      "flac",
      "opus",
      "m4a",
      "淡入淡出",
      "音量归一化",
      "audio cutter",
      "audio converter",
      "spectrogram",
      "lossless check",
      "wavesurfer",
    ],
    features: [
      [
        "波形裁剪与响度处理",
        "Interactive WaveSurfer waveform region trim, fade in/out, peak normalization, gain and mono mixdown",
        "trim-edit",
      ],
      [
        "音频体检与格式转换",
        "Peak/RMS/clipping acoustic report, resampling, channel mix and WAV/M4A/WebM/FLAC conversion",
        "convert",
      ],
      [
        "FFT 频谱图与假无损鉴真",
        "Radix-2 FFT & Hann STFT spectrogram heatmap with brick-wall cutoff detection and HD PNG export",
        "spectrogram",
      ],
    ],
  },
  {
    id: "parquet-sql-workbench",
    translationKey: "parquetSqlWorkbench",
    category: "developer",
    accepts: ["file", "text"],
    seo: {
      title: "Parquet / Arrow 列式数据集秒开检视与 DuckDB SQL 分析台",
      description:
        "纯浏览器离线列式数据工作台：首屏零 WASM 纯 JS 秒开预览 Parquet、深度体检 Schema 与 RowGroup 压缩统计、双向互转 CSV/JSONL/JSON/Excel，并按需懒加载单线程 DuckDB-WASM 本地执行 Parquet / Arrow 分析型 SQL。",
    },
    keywords: [
      "parquet",
      "arrow",
      "ipc",
      "feather",
      "duckdb",
      "duckdb-wasm",
      "hyparquet",
      "列式存储",
      "数据集预览",
      "parquet查看器",
      "parquet转csv",
      "parquet转excel",
      "csv转parquet",
      "json转parquet",
      "rowgroup",
      "schema",
      "huggingface",
      "parquet viewer",
      "parquet sql",
    ],
    features: [
      [
        "Parquet 秒开数据预览",
        "Instant zero-WASM pure-JS Parquet preview with pagination, column filter, sorting & BigInt/JSON cell inspector",
        "preview",
      ],
      [
        "Schema 与 RowGroup 压缩体检",
        "Inspect physical/logical Schema, formatted pandas/Arrow Key-Value metadata & per-RowGroup compression stats",
        "schema",
      ],
      [
        "Parquet ⇄ CSV / JSONL / JSON / Excel 互转",
        "Export Parquet slices to CSV/JSONL/JSON/XLSX or convert CSV/JSONL/JSON into standard Parquet with custom column types",
        "convert",
      ],
      [
        "按需 DuckDB-WASM 本地分析 SQL",
        "Lazy-loaded single-thread DuckDB-WASM SQL workbench for Parquet and Arrow IPC files with SUMMARIZE and audit templates",
        "sql",
      ],
    ],
  },
  {
    id: "archive-extractor",
    translationKey: "archiveExtractor",
    category: "developer",
    accepts: ["file"],
    seo: {
      title: "多格式压缩包本地浏览解压与转 ZIP 工具",
      description:
        "纯浏览器离线多格式压缩包工作台：支持 .7z、.rar (v4/v5)、.tar、.tar.gz、.tar.xz、.tar.bz2、.tar.zst、.gz、.xz、.zst 与 .zip 树状浏览、安全文本/位图预览、文件名编码乱码实时修复、Zip-Slip 路径清洗、按需提取与一键离线重打包为通用 UTF-8 ZIP。",
    },
    keywords: [
      "archive",
      "7z",
      "rar",
      "tar",
      "tar.gz",
      "tgz",
      "tar.xz",
      "tar.bz2",
      "tar.zst",
      "zst",
      "xz",
      "zip",
      "解压",
      "压缩包",
      "在线解压",
      "7z转zip",
      "rar转zip",
      "乱码修复",
      "gbk乱码",
      "zip slip",
      "archive extractor",
    ],
    features: [
      [
        "多格式树状浏览与安全预览",
        "Browse .7z, .rar (v4/v5), .tar.*, .zst, .xz, .gz and .zip locally with live GB18030/UTF-8 encoding repair and safe text/raster preview",
        "browse",
      ],
      [
        "按需单文件 / 批量选择提取",
        "Select entries by folder or search filter, download individual files, bundle selected items to UTF-8 ZIP, or forward via SendToMenu",
        "extract",
      ],
      [
        "一键离线转标准 UTF-8 ZIP",
        "Convert any supported archive into a portable UTF-8 .zip offline with compression levels, Zip-Slip sanitization summary, and cancel support",
        "to-zip",
      ],
    ],
  },
  {
    id: "font-subsetter",
    translationKey: "fontSubsetter",
    category: "developer",
    accepts: ["file", "text"],
    seo: {
      title: "中英文字体检视、WOFF2 转换与子集化精简器",
      description:
        "纯浏览器离线 Web Worker 运行 HarfBuzz 与 Google WOFF2 WASM：支持按文案、常用 3500+ 汉字与自定义 Unicode 区间对 TTF/OTF/WOFF/WOFF2 子集化瘦身并生成 @font-face CSS，无损互转 WOFF2，以及字体元数据体检、可变轴（fvar）实时预览与分页矢量字形网格。",
    },
    keywords: [
      "font",
      "subset",
      "font subsetter",
      "woff2",
      "woff",
      "ttf",
      "otf",
      "harfbuzz",
      "opentype",
      "variable font",
      "fvar",
      "font-face",
      "unicode-range",
      "字体子集",
      "字体裁剪",
      "字体精简",
      "字体压缩",
      "中文字体压缩",
      "woff2转换",
      "ttf转woff2",
      "字体检视",
      "字形查看",
      "可变字体",
    ],
    features: [
      [
        "中英文字体子集化精简",
        "Subset TTF, OTF, WOFF, and WOFF2 offline in HarfBuzz WASM with custom copy, 3500+ CJK preset, Unicode ranges, and @font-face CSS",
        "subset",
      ],
      [
        "TTF / OTF ⇄ WOFF2 格式互转",
        "Lossless full-font TTF/OTF to WOFF2 Brotli compression and WOFF2/WOFF to SFNT decoding in Web Worker with @font-face generator",
        "convert",
      ],
      [
        "字体体检、字形网格与可变轴预览",
        "Inspect OpenType metadata, table sizes, interactive fvar variable font axes via FontFace API, and searchable paginated SVG glyph grid",
        "inspect",
      ],
    ],
  },
  {
    id: "realtime-stream-tester",
    translationKey: "realtimeStreamTester",
    category: "network",
    accepts: ["text", "file"],
    seo: {
      title: "WebSocket 与 AI 流式 SSE 实时调试器",
      description:
        "纯浏览器直连调试 OpenAI / Anthropic / Gemini / Ollama POST/GET 流式 SSE，实时统计 TTFT 首字延迟与吞吐、聚合思考链与正文并内置离线 Mock AI 流；同时支持 WebSocket 双向 Text/JSON/Hex 帧与定时心跳，以及离线 SSE/NDJSON/HAR 日志回放诊断。",
    },
    keywords: [
      "sse",
      "websocket",
      "ws",
      "wss",
      "event-stream",
      "eventsource",
      "ai stream",
      "llm stream",
      "openai",
      "anthropic",
      "gemini",
      "ollama",
      "ttft",
      "流式调试",
      "实时流",
      "心跳",
      "思维链",
      "sse回放",
    ],
    features: [
      [
        "AI 流式 SSE 实时调试与 Mock 模拟",
        "POST/GET SSE streaming debugger for OpenAI, Anthropic, Gemini & Ollama with TTFT metrics, reasoning + content aggregation, and offline mock stream",
        "sse",
      ],
      [
        "WebSocket 双向帧与定时心跳",
        "Bidirectional ws/wss debugger with Mixed Content warning, subprotocols, periodic Ping heartbeat, Text/JSON/Hex binary frames, and JSON/NDJSON export",
        "websocket",
      ],
      [
        "离线 SSE / NDJSON / HAR 日志回放",
        "Parse captured text/event-stream, NDJSON, or HAR logs offline to reconstruct AI replies, reasoning chains, and stream diagnostics",
        "playback",
      ],
    ],
  },
  {
    id: "json-query",
    translationKey: "jsonQuery",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "JSON 查询与结构重塑沙盒（jq / JSONata / JSONPath）",
      description:
        "在浏览器后台 Web Worker 中本地运行标准 C 版 jq 1.8.2 WASM 管道、JSONata 分组聚合与结构重塑以及禁用任意 JS eval 的安全 JSONPath 过滤提取，内置 K8s Pods / 云账单 / GitHub Events 示例、精选配方与 10 秒超时熔断。",
    },
    keywords: [
      "jq",
      "jq-wasm",
      "jsonata",
      "jsonpath",
      "json pointer",
      "ndjson",
      "jsonl",
      "json query",
      "json filter",
      "json transform",
      "json查询",
      "json过滤",
      "json重塑",
      "jq在线",
    ],
    features: [
      [
        "jq 1.8.2 WASM 管道沙盒",
        "Run native C jq 1.8.2 WASM pipelines in a 10s timeout-guarded Worker with -r, -c, -S, -s flags and stderr syntax diagnostics",
        "jq",
      ],
      [
        "JSONata 结构重塑与聚合",
        "Group, aggregate, compute KPIs, and reshape nested JSON documents with JSONata inside an isolated Worker",
        "jsonata",
      ],
      [
        "安全 JSONPath 过滤与 Pointer 定位",
        "Eval-free safe JSONPath filtering with RFC 6901 JSON Pointer list and strict eval: false mode",
        "jsonpath",
      ],
    ],
  },
  {
    id: "sql-ddl-workbench",
    translationKey: "sqlDdlWorkbench",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "SQL DDL 解析、交互式 ER 关系图与 ORM 模型生成台",
      description:
        "纯浏览器离线按方言解析 MySQL / PostgreSQL / SQLite DDL（CREATE TABLE / ALTER TABLE / CREATE INDEX），生成可拖拽缩放的交互式 ER 关系图并导出高保真 SVG/PNG，一键生成 Prisma、Drizzle ORM、Go GORM 与 TypeScript + Zod 代码，同时执行无主键、未索引外键与循环外键依赖体检。",
    },
    keywords: [
      "sql",
      "ddl",
      "er diagram",
      "erd",
      "entity relationship",
      "schema",
      "prisma",
      "drizzle",
      "gorm",
      "zod",
      "orm",
      "mysql",
      "postgresql",
      "sqlite",
      "ER图",
      "数据库建模",
      "建表语句",
      "外键关系",
      "ORM生成",
      "Schema体检",
    ],
    features: [
      [
        "SQL DDL 转交互式 ER 关系图",
        "Parse MySQL, PostgreSQL, and SQLite DDL locally into a draggable ER diagram with PK/FK/UQ/NN badges, cardinality edges, search highlight, and SVG/PNG export",
        "er-diagram",
      ],
      [
        "四目标 ORM 与强类型代码生成",
        "Generate Prisma Schema, dialect-aware Drizzle ORM, Go GORM structs, and TypeScript + Zod schemas with camelCase/snake_case and comment toggles",
        "orm-export",
      ],
      [
        "Schema 结构健康度体检与循环外键检测",
        "Audit missing or nullable primary keys, unindexed foreign keys, circular FK dependency cycles, duplicate indexes, and export structured Schema JSON",
        "schema-audit",
      ],
    ],
  },
  {
    id: "openapi-workbench",
    translationKey: "openapiWorkbench",
    category: "developer",
    accepts: ["text", "file"],
    seo: {
      title: "OpenAPI / Swagger 契约校验、3.1 升级与联调工作台",
      description:
        "纯浏览器本地内存解析校验 Swagger 2.0 与 OpenAPI 3.0 / 3.1 契约，支持 YAML ⇄ JSON 双向格式化、Swagger 2.0 一键无损升级 OpenAPI 3.1、循环安全 $ref 展开，以及端点检索、示例 JSON 载荷合成与 cURL 一键联调。",
    },
    keywords: [
      "openapi",
      "swagger",
      "openapi 3.1",
      "swagger 2.0",
      "oas",
      "api spec",
      "openapi validator",
      "swagger upgrade",
      "dereference",
      "$ref",
      "scalar",
      "curl",
      "契约校验",
      "接口文档",
      "swagger升级",
      "接口联调",
    ],
    features: [
      [
        "OpenAPI / Swagger 契约校验与互转",
        "In-memory Swagger 2.0 & OpenAPI 3.0/3.1 validation with path/line errors, contract stats, and YAML ⇄ JSON formatting",
        "validate",
      ],
      [
        "Swagger 2.0 → OpenAPI 3.1 升级与 $ref 展开",
        "Lossless Swagger 2.0 to OpenAPI 3.1.1 upgrade with change summary and circular-safe internal $ref dereferencing",
        "upgrade",
      ],
      [
        "接口端点浏览器与 cURL 联调",
        "Searchable API endpoint catalog with synthesized JSON request/response payloads, cURL snippets, and 1-click tool handoffs",
        "endpoints",
      ],
    ],
  },
  {
    id: "ssh-age-crypto",
    translationKey: "sshAgeCrypto",
    category: "security",
    accepts: ["text", "file"],
    seo: {
      title: "SSH 密钥对生成互转与 Age 现代本地加密工作台",
      description:
        "100% 浏览器本地离线生成 Ed25519 / ECDSA / RSA SSH 密钥对，在 OpenSSH、SPKI PEM、PKCS#8 PEM 与 JWK 间无损互转并计算 SHA-256、MD5、JWK Thumbprint 与 Drunken Bishop Randomart 指纹；内置现代 age 经典 X25519 与后量子混合文本/文件加解密。",
    },
    keywords: [
      "ssh",
      "ssh-keygen",
      "ed25519",
      "ecdsa",
      "rsa",
      "openssh",
      "pem",
      "pkcs8",
      "spki",
      "jwk",
      "fingerprint",
      "randomart",
      "age",
      "age-encryption",
      "x25519",
      "ml-kem",
      "post-quantum",
      "SSH密钥",
      "密钥转换",
      "公钥指纹",
      "本地文件加密",
    ],
    features: [
      [
        "SSH 密钥对离线生成",
        "Offline Ed25519, ECDSA (P-256/P-384/P-521), and RSA (2048/4096) SSH keypair generator with OpenSSH, PEM, JWK, fingerprints & Randomart",
        "ssh-keygen",
      ],
      [
        "SSH / PEM / JWK 互转与指纹体检",
        "Auto-detect and losslessly convert between OpenSSH, SPKI/PKCS#8 PEM, and JWK with SHA-256, MD5, RFC 7638 Thumbprint & Drunken Bishop Randomart",
        "ssh-convert",
      ],
      [
        "Age 现代本地加解密",
        "Classic X25519 (age1...) & post-quantum hybrid (age1pq1...) keypair manager plus recipient/passphrase ASCII Armor text & local file encryption",
        "age-crypto",
      ],
    ],
  },
  {
    id: "epub-toolkit",
    translationKey: "epubToolkit",
    category: "text",
    accepts: ["file"],
    seo: {
      title: "EPUB 本地阅读器与 Markdown 章节提取",
      description:
        "浏览器本地离线打开 .epub 电子书，零 iframe 安全阅读、提取 OPF 元数据与高清位图插图，并面向 RAG 知识库批量导出 GFM Markdown 章节压缩包或合并文本。",
    },
    keywords: [
      "epub",
      "电子书",
      "epub阅读器",
      "epub转markdown",
      "epub提取图片",
      "opf",
      "rag",
      "ebook",
      "epub reader",
      "epub to markdown",
      "epub inspector",
      "epub extractor",
    ],
    features: [
      [
        "EPUB 离线安全阅读器",
        "Zero-iframe DOMPurify-sanitized local EPUB 2/3 reader with TOC, full-book search, typography & theme controls",
        "reader",
      ],
      [
        "OPF 元数据与高清插图提取",
        "Inspect Dublin Core metadata, reading spine & container breakdown, extract safe raster cover/illustrations as ZIP",
        "metadata-images",
      ],
      [
        "RAG 批量 Markdown 章节导出",
        "Select chapters to export GFM Markdown with YAML frontmatter, token stats, numbered chapter ZIP or merged .md/.txt",
        "markdown-export",
      ],
    ],
  },
]

export const TOOL_IDS: readonly string[] = TOOL_CATALOG.map((entry) => entry.id)

const BY_ID = new Map(TOOL_CATALOG.map((entry) => [entry.id, entry]))

export function getToolEntry(id: string): ToolCatalogEntry | undefined {
  return BY_ID.get(id)
}

export function isKnownToolId(id: string): boolean {
  return BY_ID.has(id)
}
