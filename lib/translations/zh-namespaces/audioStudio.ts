/** 「audioStudio」的中文文案：只随用到它的页面加载 */
export const zhAudioStudio = {
  title: "音频波形裁剪、格式转换与 FFT 频谱鉴真",
  description:
    "浏览器纯本地解码处理音频（零上传、不申请麦克风权限）：WaveSurfer 可视化波形选区裁剪、淡入淡出与峰值归一化、重采样/多格式转换（WAV/M4A/WebM/FLAC），以及 Radix-2 FFT 高对比度频谱图与假无损高频截断鉴真。",
  localPrivacyBadge: "纯本地 Web Audio / WebCodecs 处理 · 零上传 · 零麦克风权限",
  webCodecsReadyBadge: "WebCodecs 音频编码可用",
  webCodecsFallbackBadge: "WAV 保底模式（WebCodecs 受限）",

  // Tabs
  tabTrimEdit: "波形裁剪与响度",
  tabConvert: "体检与格式转换",
  tabSpectrogram: "FFT 频谱与鉴真",

  // Upload & Source Deck
  uploadTitle: "拖入或点击选择本地音频文件",
  uploadDescription:
    "支持 MP3、WAV、FLAC、OGG/Opus、M4A/AAC、WebM、AIFF（单文件上限 256 MB / 30 分钟），全程在浏览器本地解码",
  uploadPickBtn: "选择音频文件",
  replaceFileBtn: "更换音频",
  clearFileBtn: "清空",
  demoFullbandBtn: "加载示例：真无损全频 (44.1 kHz)",
  demoCutoffBtn: "加载示例：16 kHz 截断假无损",
  incomingLoadedNotice: "已接收传入音频「{name}」并完成本地解码。",
  demoLoadedNotice: "已生成本地测试音频「{name}」，可直接体验波形裁剪、格式转换与 FFT 频谱鉴真。",

  // Source metadata pills
  metaDuration: "时长",
  metaSampleRate: "采样率",
  metaChannels: "声道",
  metaFormat: "容器 / 编码",
  metaFileSize: "文件大小",
  metaBitrate: "估算码率",
  metaPeakDbfs: "峰值电平",
  metaRmsDbfs: "RMS 响度",
  metaCrestFactor: "波峰因数",
  metaDcOffset: "直流偏置",
  metaClippedSamples: "削波样本",
  metaNyquist: "奈奎斯特频率",
  channelsMono: "单声道 (1 ch)",
  channelsStereo: "立体声 (2 ch)",
  channelsMulti: "{count} 声道",
  clippingCleanBadge: "无削波",
  clippingWarnBadge: "检测到 {count} 处削波 ({pct}%)",

  // Progress & Cancel
  stage_decode: "正在本地解码音频与统计声学指标…",
  stage_process: "正在应用裁剪、响度与重采样 DSP…",
  stage_encode: "正在编码封装输出音频…",
  stage_spectrogram: "正在后台 Worker 计算 STFT 频谱与截断分析…",
  cancelTaskBtn: "取消处理",
  cancelledBanner: "已取消当前音频处理任务。",

  // Mode 1: Trim & Loudness
  waveformTitle: "交互式波形与选区裁剪",
  waveformHint: "拖动选区左右边缘精调起止点，点击波形定位播放头，支持选区循环试听。",
  playPauseBtn: "播放 / 暂停",
  playBtn: "播放",
  pauseBtn: "暂停",
  playRegionBtn: "试听选区",
  loopRegionLabel: "循环试听选区",
  resetRegionBtn: "重置全选",
  zoomLabel: "波形缩放",
  playheadLabel: "当前播放头：{time}",
  setStartFromPlayheadBtn: "设为起点",
  setEndFromPlayheadBtn: "设为终点",
  startTimeLabel: "开始时间 (MM:SS.dd)",
  endTimeLabel: "结束时间 (MM:SS.dd)",
  selectedDurationLabel: "选区时长：{duration}",

  dspSectionTitle: "响度与淡入淡出处理",
  fadeInLabel: "淡入时长 (秒, 0–10)",
  fadeOutLabel: "淡出时长 (秒, 0–10)",
  normalizeLabel: "峰值归一化 (Peak Normalize)",
  normalizeHint: "按选区最大峰值自动拉升至目标电平，防止削波失真。",
  targetPeakLabel: "目标峰值 (dBFS, -12 至 -0.1)",
  gainDbLabel: "手动增益 (dB, -12 至 +12)",
  mixToMonoLabel: "混缩为单声道 (Mono Mixdown)",
  mixToMonoHint: "将左右声道等权合并为单声道，常用于语音播客与减半 PCM 体积。",
  exportFormatLabel: "输出格式",
  trimRunBtn: "处理并导出音频",
  trimOutputTitle: "裁剪与响度处理结果",
  trimDownloadBtn: "下载处理音频",
  sendSourceTrim: "音频工坊 · 波形裁剪产物",

  // Format options & availability
  formatWav16: "WAV 16-bit PCM（无损 · 全浏览器支持）",
  formatWav24: "WAV 24-bit PCM（母带级无损 · 全浏览器支持）",
  formatM4a: "M4A (AAC · WebCodecs 编码)",
  formatWebm: "WebM (Opus · WebCodecs 编码)",
  formatFlac: "FLAC（无损压缩 · WebCodecs 编码）",
  codecSupportedTag: "可用",
  codecUnavailableTag: "浏览器不支持",
  codecCapabilityHint:
    "WAV 16/24-bit 采用纯 TS 编码器，100% 全浏览器可用；M4A / WebM / FLAC 依据当前浏览器 WebCodecs AudioEncoder 运行时能力动态启用。",

  // Mode 2: Health Inspect & Convert
  healthTitle: "音频声学体检报告",
  healthDesc: "本地逐样本扫描峰值电平、RMS 平均响度、波峰因数与削波点，辅助判断录音底噪与过载风险。",
  convertSectionTitle: "重采样、声道与格式转换",
  sampleRateLabel: "目标采样率",
  sampleRateOriginal: "保持原样 ({rate})",
  sampleRate48k: "48 kHz（视频 / 广播标准）",
  sampleRate44k1: "44.1 kHz（CD / 音乐标准）",
  sampleRate22k05: "22.05 kHz（轻量化语音）",
  channelModeLabel: "目标声道",
  channelModeOriginal: "保持原样",
  channelModeStereo: "立体声 (2 ch)",
  channelModeMono: "单声道 (1 ch)",
  bitrateLabel: "有损编码码率 (M4A / WebM)",
  filePrefixLabel: "导出文件名前缀",
  filePrefixPlaceholder: "留空则沿用原文件名",
  convertRunBtn: "开始格式转换",
  convertOutputTitle: "格式转换产物与对比",
  convertDownloadBtn: "下载转换音频",
  sendSourceConvert: "音频工坊 · 格式转换产物",

  // Mode 3: FFT Spectrogram & Lossless Authenticity
  spectrogramTitle: "FFT 时频谱图与假无损高频鉴真",
  spectrogramDesc:
    "后台 Web Worker 执行 Radix-2 Cooley-Tukey FFT 与 Hann 窗 STFT，高对比度可视化 0 Hz 至奈奎斯特频率的能量分布，自动探测高频砖墙截断（Brick-Wall Cutoff）。",
  fftSizeLabel: "FFT 窗口大小",
  fftSize1024: "1024 点（快速 / 高时间精度）",
  fftSize2048: "2048 点（均衡推荐）",
  fftSize4096: "4096 点（高频率分辨率）",
  colormapLabel: "热力图配色",
  colormapMagma: "Magma（经典高对比）",
  colormapViridis: "Viridis（科学感知均匀）",
  colormapGrayscale: "Grayscale（灰度打印）",
  dynamicRangeLabel: "动态范围 (dB, 60–120)",
  analyzeSpectrogramBtn: "生成 / 刷新频谱图",
  exportPngBtn: "导出高清频谱图 PNG",
  downloadPngBtn: "下载频谱图 PNG",
  spectrogramPngReady: "已生成 1400 × 680 高清频谱图 PNG，可直接下载或发送至图片工具继续编辑。",
  sendSourceSpectrogram: "音频工坊 · FFT 频谱图 PNG",

  // Spectrogram Canvas Labels (localized for both preview & PNG export)
  canvasSubtitle: "{rate} · Nyquist {nyquist} · FFT {fft} · {duration}",
  canvasCutoffMarker: "检测截断 ≈ {khz} kHz",
  canvasFreqAxis: "频率 (kHz)",
  canvasTimeAxis: "时间 (MM:SS)",
  canvasDbAxis: "dBFS",

  // Authenticity Report
  authReportTitle: "假无损高频截断分析结果",
  authCutoffMetric: "估算高频截止",
  authMidBandMetric: "中高频参考 (6–12 kHz)",
  authHighBandMetric: "高频区 (16–20 kHz)",
  authUltraBandMetric: "极高频区 (>20 kHz)",
  authCliffDropMetric: "高频悬崖陡降",
  authConfidenceHigh: "置信度：高",
  authConfidenceMedium: "置信度：中",
  authConfidenceLow: "置信度：低",
  authNoCutoff: "未检出明显截断",
  verdict_likely_lossless: "大概率真无损 / 全频段内容 (>21 kHz)",
  verdictDesc_likely_lossless:
    "20 kHz 以上仍检测到连贯的高频谐波/空气感能量，未发现典型的有损编码器砖墙低通截断。",
  verdict_suspect_320k: "疑似 320 kbps 有损转制 (~20 kHz 截断)",
  verdictDesc_suspect_320k:
    "频谱在约 20 kHz 处出现明显衰减悬崖，常见于 320 kbps MP3 / 高码率 AAC 转封为 FLAC/WAV。",
  verdict_suspect_192_256k: "疑似 192–256 kbps 有损转制 (~18.5–19.5 kHz 截断)",
  verdictDesc_suspect_192_256k:
    "频谱在 18.5–19.5 kHz 区间急剧跌落，符合中高等码率有损压缩的典型低通滤波特征。",
  verdict_suspect_128k: "高度疑似 128 kbps 假无损 (~16 kHz 砖墙截断)",
  verdictDesc_suspect_128k:
    "频谱在约 16 kHz 处存在陡峭的砖墙截断，16 kHz 以上几乎归零，高度吻合 128 kbps MP3 等低码率源升频转制。",
  verdict_low_sample_rate: "低采样率音频（奈奎斯特频率低于 17 kHz）",
  verdictDesc_low_sample_rate:
    "当前采样率的奈奎斯特上限不足 17 kHz，物理上无法承载 CD 级高频信息，无需进行假无损高频鉴真。",
  verdict_inconclusive: "高频信息不足，结论仅供参考",
  verdictDesc_inconclusive:
    "音频在中高频段缺乏宽带能量（如纯人声独白、柔和钢琴、低频测试音或静音片段），无法仅凭频谱截断判定来源。",
  authDisclaimer:
    "客观说明：FFT 频谱截断属于声学启发式辅助判断。部分现代高码率 AAC/Opus 编码、复古模拟录音、母带刻意低通滤波或纯人声/柔和器乐也可能在 16–20 kHz 自然滚降，请结合频谱视觉形态综合判断。",

  // Result comparison grid
  statOriginalSize: "原始体积",
  statOutputSize: "输出体积",
  statSavings: "体积变化",
  statElapsed: "处理耗时",
  statSavedPct: "减少 {pct}%",
  statIncreasedPct: "增加 {pct}%",
  statUnchangedPct: "体积持平",
  statOutputSummary: "{format} · {rate} · {channels} · 峰值 {peak} dBFS",

  // Errors
  errorTitle_emptyFile: "文件为空",
  errorDesc_emptyFile: "所选音频文件大小为 0 字节，请重新选择有效的本地音频文件。",
  errorTitle_fileTooLarge: "文件超过大小上限",
  errorDesc_fileTooLarge: "单个音频文件不得超过 256 MB，请选择更小的音频文件。",
  errorTitle_unsupportedFormat: "不支持的音频格式或 MIME 类型",
  errorDesc_unsupportedFormat:
    "请提供标准音频文件（MP3、WAV、FLAC、OGG/Opus、M4A/AAC、WebM、AIFF），拒绝非音频 MIME 伪装文件。",
  errorTitle_decodeFailed: "音频解码失败",
  errorDesc_decodeFailed: "当前浏览器 Web Audio API 无法解码该文件，请确认文件未损坏或尝试转为 WAV/MP3。",
  errorTitle_audioTooLong: "音频时长或采样数超出内存安全预算",
  errorDesc_audioTooLong:
    "为防止浏览器标签页 OOM，单次解码限制在 30 分钟且总采样数不超过 1.2 亿样本。请分段处理较长音频。",
  errorTitle_outputTooLarge: "导出音频超过 256 MB 内存上限",
  errorDesc_outputTooLarge: "未压缩 24-bit WAV 体积较大，请缩短裁剪区间、改用 16-bit WAV 或压缩格式（M4A / WebM）。",
  errorTitle_invalidRange: "裁剪时间区间无效",
  errorDesc_invalidRange: "请确保结束时间大于开始时间，且选区时长不少于 0.05 秒。",
  errorTitle_invalidOptions: "处理参数超出有效范围",
  errorDesc_invalidOptions: "请检查淡入淡出（0–10 秒）、增益（-12 至 +12 dB）、目标峰值及动态范围参数。",
  errorTitle_encoderUnavailable: "当前浏览器不支持所选编码器",
  errorDesc_encoderUnavailable:
    "当前浏览器 WebCodecs AudioEncoder 不支持该编码/采样率组合，请切换为全浏览器保底的 WAV 16-bit / 24-bit。",
  errorTitle_canvasUnavailable: "无法初始化 Canvas 绘图上下文",
  errorDesc_canvasUnavailable: "当前环境不支持 Canvas 2D 渲染，无法生成频谱图图像。",
  errorTitle_cancelled: "任务已取消",
  errorDesc_cancelled: "当前音频处理任务已被中止。",
  errorTitle_processingFailed: "音频处理失败",
  errorDesc_processingFailed: "本地 DSP 处理或封装编码时发生异常，请尝试切换输出格式或采样率后重试。",
}
