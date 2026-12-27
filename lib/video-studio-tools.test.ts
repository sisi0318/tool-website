import { describe, expect, it } from "vitest"

import { en } from "@/lib/translations/en"
import { zhVideoStudio } from "@/lib/translations/zh-namespaces/videoStudio"
import {
  VIDEO_STUDIO_LIMITS,
  VideoStudioError,
  alignToEvenDimension,
  buildOutputFileName,
  computeCompressionMetrics,
  computeTargetVideoDimensions,
  detectWebCodecsCapabilities,
  extractFileExtension,
  formatBitrate,
  formatFileSize,
  formatTimestamp,
  inferExtensionFromVideoMime,
  isSafeVideoMime,
  normalizeTrimRange,
  parseTimestampInput,
  planGifExport,
  resolveGifLoopCount,
  resolveTargetFps,
  resolveVideoBitrateBps,
  resolveVideoStudioFeature,
  sanitizeVideoStem,
  validateVideoFile,
} from "./video-studio-tools"

describe("video-studio-tools", () => {
  describe("resolveVideoStudioFeature", () => {
    it("maps canonical feature params and aliases to the 4 studio modes", () => {
      expect(resolveVideoStudioFeature("trim")).toBe("trim")
      expect(resolveVideoStudioFeature("compress")).toBe("compress")
      expect(resolveVideoStudioFeature("resize")).toBe("compress")
      expect(resolveVideoStudioFeature("audio")).toBe("audio")
      expect(resolveVideoStudioFeature("mute")).toBe("audio")
      expect(resolveVideoStudioFeature("extract")).toBe("audio")
      expect(resolveVideoStudioFeature("to-gif")).toBe("to-gif")
      expect(resolveVideoStudioFeature("gif")).toBe("to-gif")
      expect(resolveVideoStudioFeature("UNKNOWN")).toBe("trim")
      expect(resolveVideoStudioFeature(undefined)).toBe("trim")
    })
  })

  describe("detectWebCodecsCapabilities", () => {
    it("reports supported when core video WebCodecs APIs exist", () => {
      const caps = detectWebCodecsCapabilities({
        VideoDecoder: () => {},
        VideoEncoder: () => {},
        VideoFrame: () => {},
        AudioDecoder: () => {},
        AudioEncoder: () => {},
        AudioData: () => {},
      })
      expect(caps.supported).toBe(true)
      expect(caps.missingApis).toEqual([])
    })

    it("reports missing APIs cleanly when WebCodecs is unavailable", () => {
      const caps = detectWebCodecsCapabilities({})
      expect(caps.supported).toBe(false)
      expect(caps.hasVideoDecoder).toBe(false)
      expect(caps.hasVideoEncoder).toBe(false)
      expect(caps.hasVideoFrame).toBe(false)
      expect(caps.missingApis).toEqual([
        "VideoDecoder",
        "VideoEncoder",
        "VideoFrame",
        "AudioDecoder",
        "AudioEncoder",
        "AudioData",
      ])
    })
  })

  describe("validateVideoFile & extractFileExtension", () => {
    it("accepts valid video files by MIME or extension", () => {
      expect(extractFileExtension("Demo.Clip.MP4")).toBe(".mp4")
      expect(extractFileExtension("noext")).toBe("")

      expect(
        validateVideoFile({ name: "clip.mp4", size: 1024, type: "video/mp4" }),
      ).toEqual({ extension: ".mp4", mime: "video/mp4" })

      // MKV files often arrive with empty MIME or octet-stream on Windows
      expect(
        validateVideoFile({ name: "recording.mkv", size: 4096, type: "" }),
      ).toEqual({ extension: ".mkv", mime: "" })
      expect(
        validateVideoFile({ name: "recording.mp4", size: 4096, type: "application/octet-stream" }),
      ).toEqual({ extension: ".mp4", mime: "application/octet-stream" })
      expect(isSafeVideoMime("video/webm; codecs=vp9")).toBe(true)
      expect(isSafeVideoMime("application/pdf")).toBe(false)
      expect(isSafeVideoMime("video/svg+xml")).toBe(false)
      expect(inferExtensionFromVideoMime("video/webm; codecs=vp9")).toBe("webm")
      expect(inferExtensionFromVideoMime("video/quicktime")).toBe("mov")
    })

    it("rejects empty, oversized, non-video files, and explicit non-video MIMEs with .mp4 extension", () => {
      expect(() =>
        validateVideoFile({ name: "empty.mp4", size: 0, type: "video/mp4" }),
      ).toThrowError(VideoStudioError)

      try {
        validateVideoFile({
          name: "huge.mp4",
          size: VIDEO_STUDIO_LIMITS.maxInputBytes + 1,
          type: "video/mp4",
        })
      } catch (err) {
        expect(err).toBeInstanceOf(VideoStudioError)
        expect((err as VideoStudioError).code).toBe("fileTooLarge")
      }

      for (const badFile of [
        { name: "notes.txt", size: 128, type: "text/plain" },
        { name: "notes.txt", size: 128, type: "application/octet-stream" },
        { name: "fake.mp4", size: 512, type: "application/pdf" },
        { name: "spoofed.mp4", size: 512, type: "text/plain" },
        { name: "xss.mp4", size: 512, type: "image/svg+xml" },
      ]) {
        try {
          validateVideoFile(badFile)
          expect.unreachable(`Expected ${badFile.name} (${badFile.type}) to be rejected`)
        } catch (err) {
          expect(err).toBeInstanceOf(VideoStudioError)
          expect((err as VideoStudioError).code).toBe("unsupportedFormat")
        }
      }
    })
  })

  describe("parseTimestampInput & formatTimestamp", () => {
    it("parses SS, MM:SS, HH:MM:SS with optional decimals", () => {
      expect(parseTimestampInput("12.5")).toBe(12.5)
      expect(parseTimestampInput("01:30")).toBe(90)
      expect(parseTimestampInput("01:05.25")).toBe(65.25)
      expect(parseTimestampInput("01:02:03.5")).toBe(3723.5)
      expect(parseTimestampInput("0")).toBe(0)
    })

    it("rejects negative, malformed, or out-of-range sexagesimal timestamps", () => {
      expect(parseTimestampInput("")).toBeNull()
      expect(parseTimestampInput("-5")).toBeNull()
      expect(parseTimestampInput("01:60")).toBeNull()
      expect(parseTimestampInput("01:65:10")).toBeNull()
      expect(parseTimestampInput("1:2:3:4")).toBeNull()
      expect(parseTimestampInput("abc")).toBeNull()
    })

    it("formats timestamps consistently", () => {
      expect(formatTimestamp(0)).toBe("00:00.00")
      expect(formatTimestamp(-3)).toBe("00:00.00")
      expect(formatTimestamp(65.25)).toBe("01:05.25")
      expect(formatTimestamp(3723.5)).toBe("01:02:03.50")
      expect(formatTimestamp(90, false)).toBe("01:30")
    })
  })

  describe("normalizeTrimRange", () => {
    it("clamps valid ranges within duration and rejects invalid ranges", () => {
      expect(normalizeTrimRange(-2, 12, 10)).toEqual({
        startSec: 0,
        endSec: 10,
        clipDurationSec: 10,
      })
      expect(normalizeTrimRange(1.25, 4.75, 10)).toEqual({
        startSec: 1.25,
        endSec: 4.75,
        clipDurationSec: 3.5,
      })
      expect(() => normalizeTrimRange(5, 5.05, 10)).toThrowError(VideoStudioError)
      expect(() => normalizeTrimRange(6, 2, 10)).toThrowError(VideoStudioError)
      expect(() => normalizeTrimRange(0, 1, 0)).toThrowError(VideoStudioError)
    })
  })

  describe("alignToEvenDimension & computeTargetVideoDimensions", () => {
    it("aligns odd pixel dimensions to even integers for H.264 compatibility", () => {
      expect(alignToEvenDimension(1281)).toBe(1282)
      expect(alignToEvenDimension(721)).toBe(722)
      expect(alignToEvenDimension(1)).toBe(2)
      expect(alignToEvenDimension(9999, 2, 3840)).toBe(3840)
    })

    it("computes even aspect-preserving target dimensions without upscaling presets", () => {
      // 1920x1080 -> 720p => 1280x720
      expect(computeTargetVideoDimensions(1920, 1080, "720p")).toEqual({
        width: 1280,
        height: 720,
        scaled: true,
      })
      // Portrait 1080x1920 -> 720p => 720x1280
      expect(computeTargetVideoDimensions(1080, 1920, "720p")).toEqual({
        width: 720,
        height: 1280,
        scaled: true,
      })
      // Small video 640x360 with 1080p preset should NOT upscale
      expect(computeTargetVideoDimensions(640, 360, "1080p")).toEqual({
        width: 640,
        height: 360,
        scaled: false,
      })
      // Odd original dimensions get rounded to even
      expect(computeTargetVideoDimensions(853, 481, "original")).toEqual({
        width: 854,
        height: 482,
        scaled: true,
      })
      // Custom odd width 641 -> aligned to 642 and even height
      const custom = computeTargetVideoDimensions(1920, 1080, "custom", 641)
      expect(custom.width % 2).toBe(0)
      expect(custom.height % 2).toBe(0)
      expect(custom.width).toBe(642)
      expect(custom.scaled).toBe(true)

      expect(() => computeTargetVideoDimensions(1920, 1080, "custom", 50)).toThrowError(
        VideoStudioError,
      )
    })
  })

  describe("resolveVideoBitrateBps & resolveTargetFps", () => {
    it("computes bounded heuristic bitrates and honors custom Mbps", () => {
      const compact = resolveVideoBitrateBps("compact", 1280, 720, 30)
      const balanced = resolveVideoBitrateBps("balanced", 1280, 720, 30)
      const high = resolveVideoBitrateBps("high", 1280, 720, 30)
      expect(compact).toBeLessThan(balanced)
      expect(balanced).toBeLessThan(high)
      expect(resolveVideoBitrateBps("custom", 1280, 720, 30, 3.5)).toBe(3_500_000)
      expect(() => resolveVideoBitrateBps("custom", 1280, 720, 30, 0.05)).toThrowError(
        VideoStudioError,
      )
    })

    it("only caps FPS when source FPS exceeds target cap", () => {
      expect(resolveTargetFps(60, "30")).toBe(30)
      expect(resolveTargetFps(24, "30")).toBeUndefined()
      expect(resolveTargetFps(null, "24")).toBe(24)
      expect(resolveTargetFps(60, "original")).toBeUndefined()
    })
  })

  describe("planGifExport & resolveGifLoopCount", () => {
    it("builds a safe GIF extraction plan with timestamps and budget stats", () => {
      expect(resolveGifLoopCount("infinite", 3)).toBe(0)
      expect(resolveGifLoopCount("once", 3)).toBeNull()
      expect(resolveGifLoopCount("custom", 5)).toBe(5)
      expect(() => resolveGifLoopCount("custom", 0)).toThrowError(VideoStudioError)

      const plan = planGifExport({
        startSec: 1,
        endSec: 4,
        durationSec: 10,
        srcWidth: 1920,
        srcHeight: 1080,
        fps: 10,
        width: 480,
        maxColors: 128,
        paletteMode: "per-frame",
        loopOption: "infinite",
        loopCount: 1,
      })
      expect(plan.width).toBe(480)
      expect(plan.height).toBe(270)
      expect(plan.frameCount).toBe(30)
      expect(plan.delayMs).toBe(100)
      expect(plan.timestamps).toHaveLength(30)
      expect(plan.timestamps[0]).toBe(1)
      expect(plan.loopCount).toBe(0)
      expect(plan.totalPixels).toBe(30 * 480 * 270)
    })

    it("enforces duration, frame count, and pixel memory safety budgets", () => {
      // Duration > 30s
      expect(() =>
        planGifExport({
          startSec: 0,
          endSec: 35,
          durationSec: 60,
          srcWidth: 1280,
          srcHeight: 720,
          fps: 5,
          width: 320,
          maxColors: 128,
          paletteMode: "global",
          loopOption: "infinite",
          loopCount: 1,
        }),
      ).toThrowError(/gifDurationExceeded/)

      // Frame count > 200 (15s * 20 FPS = 300 frames)
      expect(() =>
        planGifExport({
          startSec: 0,
          endSec: 15,
          durationSec: 20,
          srcWidth: 1280,
          srcHeight: 720,
          fps: 20,
          width: 320,
          maxColors: 128,
          paletteMode: "global",
          loopOption: "infinite",
          loopCount: 1,
        }),
      ).toThrowError(/gifFrameLimit/)

      // Pixel budget > 120 MP (200 frames * 960 * 960 = 184.32 MP)
      expect(() =>
        planGifExport({
          startSec: 0,
          endSec: 10,
          durationSec: 20,
          srcWidth: 1000,
          srcHeight: 1000,
          fps: 20,
          width: 960,
          maxColors: 128,
          paletteMode: "global",
          loopOption: "infinite",
          loopCount: 1,
        }),
      ).toThrowError(/gifPixelBudgetExceeded/)
    })
  })

  describe("formatting & naming helpers", () => {
    it("computes compression savings and formats sizes/bitrates/filenames", () => {
      const saved = computeCompressionMetrics(10_000_000, 2_500_000)
      expect(saved.isSmaller).toBe(true)
      expect(saved.savedPercent).toBe(75)
      expect(saved.ratioPercent).toBe(25)

      expect(formatFileSize(512)).toBe("512 B")
      expect(formatFileSize(2048)).toBe("2.0 KB")
      expect(formatFileSize(5 * 1024 * 1024)).toBe("5.00 MB")

      expect(formatBitrate(null)).toBe("—")
      expect(formatBitrate(128_000)).toBe("128 kbps")
      expect(formatBitrate(4_500_000)).toBe("4.50 Mbps")

      expect(sanitizeVideoStem("My Demo / Clip?.mp4")).toBe("My-Demo-Clip")
      expect(buildOutputFileName("screen recording.mov", "trimmed", "mp4")).toBe(
        "screen-recording-trimmed.mp4",
      )
    })
  })

  describe("bilingual translation key parity", () => {
    it("keeps zhVideoStudio and en.videoStudio 100% key-aligned", () => {
      const zhKeys = Object.keys(zhVideoStudio).sort()
      const enKeys = Object.keys(en.videoStudio).sort()
      expect(zhKeys).toEqual(enKeys)
    })
  })
})
