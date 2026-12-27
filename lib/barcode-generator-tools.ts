import JsBarcode from "jsbarcode"
import Papa from "papaparse"
import { createZip, type ZipSource } from "./zip-tools"

export const BARCODE_LIMITS = {
  maxBatchRows: 500,
  maxCsvBytes: 5 * 1024 * 1024,
  maxInputLength: 120,
  maxLabelLength: 120,
  maxPngWidth: 8192,
  maxPngHeight: 8192,
  maxPngPixels: 16_000_000,
  maxBatchZipBytes: 96 * 1024 * 1024,
  minRecommendedQuietZone: 10,
  minContrastRatio: 4.5,
  criticalContrastRatio: 3.0,
} as const

export type BarcodeFormatId =
  | "CODE128"
  | "CODE128A"
  | "CODE128B"
  | "CODE128C"
  | "EAN13"
  | "ISBN13"
  | "EAN8"
  | "UPC"
  | "UPCE"
  | "CODE39"
  | "ITF14"
  | "ITF"
  | "MSI"
  | "pharmacode"
  | "codabar"

export type BarcodeFormatGroup = "general" | "retail" | "logistics" | "specialty"

export interface BarcodeFormatSpec {
  id: BarcodeFormatId
  jsBarcodeFormat: string
  group: BarcodeFormatGroup
  label: string
  sample: string
  hasCheckDigit: boolean
  supportsFlat?: boolean
}

export const BARCODE_FORMATS: readonly BarcodeFormatSpec[] = [
  {
    id: "CODE128",
    jsBarcodeFormat: "CODE128",
    group: "general",
    label: "CODE 128 (Auto)",
    sample: "TECH-2026-0088",
    hasCheckDigit: false,
  },
  {
    id: "CODE128A",
    jsBarcodeFormat: "CODE128A",
    group: "general",
    label: "CODE 128A",
    sample: "WAREHOUSE-A01",
    hasCheckDigit: false,
  },
  {
    id: "CODE128B",
    jsBarcodeFormat: "CODE128B",
    group: "general",
    label: "CODE 128B",
    sample: "Item-Label-42",
    hasCheckDigit: false,
  },
  {
    id: "CODE128C",
    jsBarcodeFormat: "CODE128C",
    group: "general",
    label: "CODE 128C",
    sample: "202604180099",
    hasCheckDigit: false,
  },
  {
    id: "EAN13",
    jsBarcodeFormat: "EAN13",
    group: "retail",
    label: "EAN-13",
    sample: "6901234567892",
    hasCheckDigit: true,
    supportsFlat: true,
  },
  {
    id: "ISBN13",
    jsBarcodeFormat: "EAN13",
    group: "retail",
    label: "ISBN-13",
    sample: "978-0-201-37962-4",
    hasCheckDigit: true,
    supportsFlat: true,
  },
  {
    id: "EAN8",
    jsBarcodeFormat: "EAN8",
    group: "retail",
    label: "EAN-8",
    sample: "96385074",
    hasCheckDigit: true,
    supportsFlat: true,
  },
  {
    id: "UPC",
    jsBarcodeFormat: "UPC",
    group: "retail",
    label: "UPC-A",
    sample: "036000291452",
    hasCheckDigit: true,
    supportsFlat: true,
  },
  {
    id: "UPCE",
    jsBarcodeFormat: "UPCE",
    group: "retail",
    label: "UPC-E",
    sample: "01234565",
    hasCheckDigit: true,
    supportsFlat: true,
  },
  {
    id: "CODE39",
    jsBarcodeFormat: "CODE39",
    group: "logistics",
    label: "CODE 39",
    sample: "ASSET-39-01",
    hasCheckDigit: false,
  },
  {
    id: "ITF14",
    jsBarcodeFormat: "ITF14",
    group: "logistics",
    label: "ITF-14",
    sample: "10012345678902",
    hasCheckDigit: true,
  },
  {
    id: "ITF",
    jsBarcodeFormat: "ITF",
    group: "logistics",
    label: "ITF (2 of 5)",
    sample: "1234567890",
    hasCheckDigit: false,
  },
  {
    id: "MSI",
    jsBarcodeFormat: "MSI",
    group: "specialty",
    label: "MSI Plessey",
    sample: "12345678",
    hasCheckDigit: false,
  },
  {
    id: "pharmacode",
    jsBarcodeFormat: "pharmacode",
    group: "specialty",
    label: "Pharmacode",
    sample: "12345",
    hasCheckDigit: false,
  },
  {
    id: "codabar",
    jsBarcodeFormat: "codabar",
    group: "specialty",
    label: "Codabar",
    sample: "A12345678B",
    hasCheckDigit: false,
  },
] as const

const FORMAT_MAP = new Map<BarcodeFormatId, BarcodeFormatSpec>(
  BARCODE_FORMATS.map((spec) => [spec.id, spec]),
)

export function getBarcodeFormatSpec(format: BarcodeFormatId): BarcodeFormatSpec {
  return FORMAT_MAP.get(format) ?? BARCODE_FORMATS[0]
}

export type BarcodeTextAlign = "left" | "center" | "right"
export type BarcodeTextPosition = "bottom" | "top"
export type BarcodeScaleFactor = 1 | 2 | 3 | 4
export type A4LabelColumns = 2 | 3 | 4

export interface BarcodeStyleOptions {
  barWidth: number
  barHeight: number
  quietZone: number
  displayValue: boolean
  fontSize: number
  textAlign: BarcodeTextAlign
  textPosition: BarcodeTextPosition
  textMargin: number
  lineColor: string
  background: string
  flat: boolean
}

export const DEFAULT_BARCODE_STYLE: BarcodeStyleOptions = {
  barWidth: 2,
  barHeight: 90,
  quietZone: 14,
  displayValue: true,
  fontSize: 16,
  textAlign: "center",
  textPosition: "bottom",
  textMargin: 4,
  lineColor: "#000000",
  background: "#FFFFFF",
  flat: false,
}

export type BarcodeErrorCode =
  | "empty"
  | "tooLong"
  | "invalidCharset"
  | "invalidLength"
  | "invalidCheckDigit"
  | "invalidIsbnPrefix"
  | "evenDigitsRequired"
  | "invalidUpceSystem"
  | "pharmacodeRange"
  | "invalidCodabar"
  | "encodeFailed"
  | "batchEmpty"
  | "batchRowLimit"
  | "csvTooLarge"
  | "pngDimensionLimit"
  | "zipSizeLimit"
  | "cancelled"

export class BarcodeToolError extends Error {
  readonly code: BarcodeErrorCode
  readonly details?: Record<string, string | number>

  constructor(code: BarcodeErrorCode, details?: Record<string, string | number>) {
    super(code)
    this.name = "BarcodeToolError"
    this.code = code
    this.details = details
  }
}

export interface BarcodeValidationSuccess {
  valid: true
  format: BarcodeFormatId
  jsBarcodeFormat: string
  rawValue: string
  normalizedValue: string
  encodedValue: string
  displayText: string
  checkDigit: string | null
  checkDigitAutoAppended: boolean
  expandedUpcA?: string
}

export interface BarcodeValidationFailure {
  valid: false
  format: BarcodeFormatId
  rawValue: string
  errorCode: BarcodeErrorCode
  expectedCheckDigit?: string
  actualCheckDigit?: string
  suggestedValue?: string
}

export type BarcodeValidationResult = BarcodeValidationSuccess | BarcodeValidationFailure

/**
 * GS1 Mod-10 check digit (used by EAN-13, ISBN-13, EAN-8, UPC-A, ITF-14).
 * Weights alternate 3, 1, 3, 1... starting from the rightmost payload digit.
 */
export function calculateGtinCheckDigit(payloadDigits: string): number {
  if (!/^[0-9]+$/.test(payloadDigits)) {
    throw new BarcodeToolError("invalidCharset")
  }
  let sum = 0
  for (let i = 0; i < payloadDigits.length; i++) {
    const digit = payloadDigits.charCodeAt(payloadDigits.length - 1 - i) - 48
    sum += digit * (i % 2 === 0 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10
}

export function calculateEan13CheckDigit(payload12: string): number {
  if (!/^[0-9]{12}$/.test(payload12)) {
    throw new BarcodeToolError("invalidLength")
  }
  return calculateGtinCheckDigit(payload12)
}

export function calculateEan8CheckDigit(payload7: string): number {
  if (!/^[0-9]{7}$/.test(payload7)) {
    throw new BarcodeToolError("invalidLength")
  }
  return calculateGtinCheckDigit(payload7)
}

export function calculateUpcACheckDigit(payload11: string): number {
  if (!/^[0-9]{11}$/.test(payload11)) {
    throw new BarcodeToolError("invalidLength")
  }
  return calculateGtinCheckDigit(payload11)
}

export function calculateItf14CheckDigit(payload13: string): number {
  if (!/^[0-9]{13}$/.test(payload13)) {
    throw new BarcodeToolError("invalidLength")
  }
  return calculateGtinCheckDigit(payload13)
}

const UPCE_EXPANSIONS = [
  "XX00000XXX",
  "XX10000XXX",
  "XX20000XXX",
  "XXX00000XX",
  "XXXX00000X",
  "XXXXX00005",
  "XXXXX00006",
  "XXXXX00007",
  "XXXXX00008",
  "XXXXX00009",
] as const

export function expandUpceToUpca(middle6: string, numberSystem: "0" | "1" = "0"): string {
  if (!/^[0-9]{6}$/.test(middle6)) {
    throw new BarcodeToolError("invalidLength")
  }
  const lastDigit = middle6.charCodeAt(5) - 48
  const template = UPCE_EXPANSIONS[lastDigit]
  let body = ""
  let idx = 0
  for (let i = 0; i < template.length; i++) {
    body += template[i] === "X" ? middle6[idx++] : template[i]
  }
  const payload11 = `${numberSystem}${body}`
  const check = calculateUpcACheckDigit(payload11)
  return `${payload11}${check}`
}

export function normalizeAndValidateBarcodeValue(
  format: BarcodeFormatId,
  rawInput: string,
): BarcodeValidationResult {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { valid: false, format, rawValue: rawInput, errorCode: "empty" }
  }
  if (trimmed.length > BARCODE_LIMITS.maxInputLength) {
    return { valid: false, format, rawValue: rawInput, errorCode: "tooLong" }
  }

  const spec = getBarcodeFormatSpec(format)

  switch (format) {
    case "CODE128": {
      if (!/^[\x00-\x7f]+$/.test(trimmed)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: trimmed,
        encodedValue: trimmed,
        displayText: trimmed,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "CODE128A": {
      if (!/^[\x00-\x5f]+$/.test(trimmed)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: trimmed,
        encodedValue: trimmed,
        displayText: trimmed,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "CODE128B": {
      if (!/^[\x20-\x7f]+$/.test(trimmed)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: trimmed,
        encodedValue: trimmed,
        displayText: trimmed,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "CODE128C": {
      const digits = trimmed.replace(/\s+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length % 2 !== 0) {
        return { valid: false, format, rawValue: rawInput, errorCode: "evenDigitsRequired" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: digits,
        encodedValue: digits,
        displayText: digits,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "EAN13": {
      const digits = trimmed.replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length === 12) {
        const check = String(calculateEan13CheckDigit(digits))
        const full = `${digits}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
        }
      }
      if (digits.length === 13) {
        const expected = String(calculateEan13CheckDigit(digits.slice(0, 12)))
        const actual = digits[12]
        if (actual !== expected) {
          return {
            valid: false,
            format,
            rawValue: rawInput,
            errorCode: "invalidCheckDigit",
            expectedCheckDigit: expected,
            actualCheckDigit: actual,
            suggestedValue: `${digits.slice(0, 12)}${expected}`,
          }
        }
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: digits,
          encodedValue: digits,
          displayText: digits,
          checkDigit: expected,
          checkDigitAutoAppended: false,
        }
      }
      return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
    }

    case "ISBN13": {
      const cleaned = trimmed.replace(/^isbn(?:-?13)?[:\s]*/i, "").replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(cleaned)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (cleaned.length !== 12 && cleaned.length !== 13) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
      }
      if (!cleaned.startsWith("978") && !cleaned.startsWith("979")) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidIsbnPrefix" }
      }
      if (cleaned.length === 12) {
        const check = String(calculateEan13CheckDigit(cleaned))
        const full = `${cleaned}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: "EAN13",
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
        }
      }
      const expected = String(calculateEan13CheckDigit(cleaned.slice(0, 12)))
      const actual = cleaned[12]
      if (actual !== expected) {
        return {
          valid: false,
          format,
          rawValue: rawInput,
          errorCode: "invalidCheckDigit",
          expectedCheckDigit: expected,
          actualCheckDigit: actual,
          suggestedValue: `${cleaned.slice(0, 12)}${expected}`,
        }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: "EAN13",
        rawValue: rawInput,
        normalizedValue: cleaned,
        encodedValue: cleaned,
        displayText: cleaned,
        checkDigit: expected,
        checkDigitAutoAppended: false,
      }
    }

    case "EAN8": {
      const digits = trimmed.replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length === 7) {
        const check = String(calculateEan8CheckDigit(digits))
        const full = `${digits}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
        }
      }
      if (digits.length === 8) {
        const expected = String(calculateEan8CheckDigit(digits.slice(0, 7)))
        const actual = digits[7]
        if (actual !== expected) {
          return {
            valid: false,
            format,
            rawValue: rawInput,
            errorCode: "invalidCheckDigit",
            expectedCheckDigit: expected,
            actualCheckDigit: actual,
            suggestedValue: `${digits.slice(0, 7)}${expected}`,
          }
        }
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: digits,
          encodedValue: digits,
          displayText: digits,
          checkDigit: expected,
          checkDigitAutoAppended: false,
        }
      }
      return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
    }

    case "UPC": {
      const digits = trimmed.replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length === 11) {
        const check = String(calculateUpcACheckDigit(digits))
        const full = `${digits}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
        }
      }
      if (digits.length === 12) {
        const expected = String(calculateUpcACheckDigit(digits.slice(0, 11)))
        const actual = digits[11]
        if (actual !== expected) {
          return {
            valid: false,
            format,
            rawValue: rawInput,
            errorCode: "invalidCheckDigit",
            expectedCheckDigit: expected,
            actualCheckDigit: actual,
            suggestedValue: `${digits.slice(0, 11)}${expected}`,
          }
        }
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: digits,
          encodedValue: digits,
          displayText: digits,
          checkDigit: expected,
          checkDigitAutoAppended: false,
        }
      }
      return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
    }

    case "UPCE": {
      const digits = trimmed.replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length === 6) {
        const upcA = expandUpceToUpca(digits, "0")
        const check = upcA[11]
        const full = `0${digits}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
          expandedUpcA: upcA,
        }
      }
      if (digits.length === 8) {
        if (digits[0] !== "0" && digits[0] !== "1") {
          return { valid: false, format, rawValue: rawInput, errorCode: "invalidUpceSystem" }
        }
        const middle6 = digits.slice(1, 7)
        const upcA = expandUpceToUpca(middle6, digits[0] as "0" | "1")
        const expected = upcA[11]
        const actual = digits[7]
        if (actual !== expected) {
          return {
            valid: false,
            format,
            rawValue: rawInput,
            errorCode: "invalidCheckDigit",
            expectedCheckDigit: expected,
            actualCheckDigit: actual,
            suggestedValue: `${digits.slice(0, 7)}${expected}`,
          }
        }
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: digits,
          encodedValue: digits,
          displayText: digits,
          checkDigit: expected,
          checkDigitAutoAppended: false,
          expandedUpcA: upcA,
        }
      }
      return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
    }

    case "CODE39": {
      const upper = trimmed.toUpperCase()
      if (!/^[0-9A-Z\-. $/+%]+$/.test(upper)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: upper,
        encodedValue: upper,
        displayText: upper,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "ITF14": {
      const digits = trimmed.replace(/[\s-]+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length === 13) {
        const check = String(calculateItf14CheckDigit(digits))
        const full = `${digits}${check}`
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: full,
          encodedValue: full,
          displayText: full,
          checkDigit: check,
          checkDigitAutoAppended: true,
        }
      }
      if (digits.length === 14) {
        const expected = String(calculateItf14CheckDigit(digits.slice(0, 13)))
        const actual = digits[13]
        if (actual !== expected) {
          return {
            valid: false,
            format,
            rawValue: rawInput,
            errorCode: "invalidCheckDigit",
            expectedCheckDigit: expected,
            actualCheckDigit: actual,
            suggestedValue: `${digits.slice(0, 13)}${expected}`,
          }
        }
        return {
          valid: true,
          format,
          jsBarcodeFormat: spec.jsBarcodeFormat,
          rawValue: rawInput,
          normalizedValue: digits,
          encodedValue: digits,
          displayText: digits,
          checkDigit: expected,
          checkDigitAutoAppended: false,
        }
      }
      return { valid: false, format, rawValue: rawInput, errorCode: "invalidLength" }
    }

    case "ITF": {
      const digits = trimmed.replace(/\s+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      if (digits.length < 2 || digits.length % 2 !== 0) {
        return { valid: false, format, rawValue: rawInput, errorCode: "evenDigitsRequired" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: digits,
        encodedValue: digits,
        displayText: digits,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "MSI": {
      const digits = trimmed.replace(/\s+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: digits,
        encodedValue: digits,
        displayText: digits,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "pharmacode": {
      const digits = trimmed.replace(/\s+/g, "")
      if (!/^[0-9]+$/.test(digits)) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCharset" }
      }
      const num = Number.parseInt(digits, 10)
      if (!Number.isSafeInteger(num) || num < 3 || num > 131070) {
        return { valid: false, format, rawValue: rawInput, errorCode: "pharmacodeRange" }
      }
      const canonical = String(num)
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: canonical,
        encodedValue: canonical,
        displayText: canonical,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }

    case "codabar": {
      const upper = trimmed.toUpperCase()
      const bodyOnly = /^[0-9\-$:/.+]+$/.test(upper)
      const wrapped = /^[A-D][0-9\-$:/.+]+[A-D]$/.test(upper)
      if (!bodyOnly && !wrapped) {
        return { valid: false, format, rawValue: rawInput, errorCode: "invalidCodabar" }
      }
      const normalized = bodyOnly ? `A${upper}A` : upper
      const display = normalized.replace(/[A-D]/g, "")
      return {
        valid: true,
        format,
        jsBarcodeFormat: spec.jsBarcodeFormat,
        rawValue: rawInput,
        normalizedValue: normalized,
        encodedValue: normalized,
        displayText: display,
        checkDigit: null,
        checkDigitAutoAppended: false,
      }
    }
  }
}

/**
 * Hex color parsing & WCAG 2.1 relative luminance / scanner compliance analysis.
 */
export function normalizeHexColor(input: string, fallback: string): string {
  const cleaned = input.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase()
  }
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[1]
    const g = cleaned[2]
    const b = cleaned[3]
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
  }
  return fallback.toUpperCase()
}

export function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHexColor(hex, "#000000")
  return [
    Number.parseInt(norm.slice(1, 3), 16),
    Number.parseInt(norm.slice(3, 5), 16),
    Number.parseInt(norm.slice(5, 7), 16),
  ]
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function computeContrastRatio(colorA: string, colorB: string): number {
  const lA = relativeLuminance(colorA)
  const lB = relativeLuminance(colorB)
  const lighter = Math.max(lA, lB)
  const darker = Math.min(lA, lB)
  return (lighter + 0.05) / (darker + 0.05)
}

export type ComplianceLevel = "pass" | "warning" | "danger"

export interface BarcodeComplianceReport {
  barColor: string
  backgroundColor: string
  barLuminance: number
  backgroundLuminance: number
  contrastRatio: number
  inverted: boolean
  lowContrast: boolean
  criticalContrast: boolean
  narrowQuietZone: boolean
  narrowBars: boolean
  level: ComplianceLevel
}

export function analyzeBarcodeCompliance(style: BarcodeStyleOptions): BarcodeComplianceReport {
  const barColor = normalizeHexColor(style.lineColor, "#000000")
  const backgroundColor = normalizeHexColor(style.background, "#FFFFFF")
  const barLuminance = relativeLuminance(barColor)
  const backgroundLuminance = relativeLuminance(backgroundColor)
  const contrastRatio = computeContrastRatio(barColor, backgroundColor)
  const inverted = barLuminance > backgroundLuminance + 0.02
  const criticalContrast = contrastRatio < BARCODE_LIMITS.criticalContrastRatio
  const lowContrast = contrastRatio < BARCODE_LIMITS.minContrastRatio
  const narrowQuietZone = style.quietZone < BARCODE_LIMITS.minRecommendedQuietZone
  const narrowBars = style.barWidth < 1.5

  let level: ComplianceLevel = "pass"
  if (inverted || criticalContrast) {
    level = "danger"
  } else if (lowContrast || narrowQuietZone || narrowBars) {
    level = "warning"
  }

  return {
    barColor,
    backgroundColor,
    barLuminance,
    backgroundLuminance,
    contrastRatio: Math.round(contrastRatio * 100) / 100,
    inverted,
    lowContrast,
    criticalContrast,
    narrowQuietZone,
    narrowBars,
    level,
  }
}

/**
 * Pure structured SVG barcode model (safe for React JSX rendering & deterministic SVG export).
 */
export interface BarcodeSvgRect {
  x: number
  y: number
  width: number
  height: number
}

export interface BarcodeSvgText {
  x: number
  y: number
  value: string
  fontFamily: string
  fontSize: number
  textAnchor: "start" | "middle" | "end"
}

export interface BarcodeSvgGroup {
  x: number
  y: number
  fill: string
  rects: BarcodeSvgRect[]
  text?: BarcodeSvgText
}

export interface BarcodeSvgModel {
  width: number
  height: number
  background: string
  groups: BarcodeSvgGroup[]
}

export interface BarcodeRenderResult {
  validation: BarcodeValidationSuccess
  model: BarcodeSvgModel
  svg: string
  width: number
  height: number
  compliance: BarcodeComplianceReport
}

interface JsBarcodeEncodingItem {
  data: string
  text?: string
  options?: {
    width?: number
    height?: number
    displayValue?: boolean
    font?: string
    fontSize?: number
    textAlign?: string
    textPosition?: string
    textMargin?: number
    lineColor?: string
    marginTop?: number
    marginBottom?: number
    marginLeft?: number
    marginRight?: number
  }
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function clampStyle(style: Partial<BarcodeStyleOptions> | undefined): BarcodeStyleOptions {
  const merged = { ...DEFAULT_BARCODE_STYLE, ...style }
  return {
    barWidth: Math.min(4, Math.max(1, Number.isFinite(merged.barWidth) ? merged.barWidth : 2)),
    barHeight: Math.min(200, Math.max(30, Math.round(Number.isFinite(merged.barHeight) ? merged.barHeight : 90))),
    quietZone: Math.min(40, Math.max(0, Math.round(Number.isFinite(merged.quietZone) ? merged.quietZone : 14))),
    displayValue: Boolean(merged.displayValue),
    fontSize: Math.min(32, Math.max(10, Math.round(Number.isFinite(merged.fontSize) ? merged.fontSize : 16))),
    textAlign: merged.textAlign === "left" || merged.textAlign === "right" ? merged.textAlign : "center",
    textPosition: merged.textPosition === "top" ? "top" : "bottom",
    textMargin: Math.min(12, Math.max(0, Math.round(Number.isFinite(merged.textMargin) ? merged.textMargin : 4))),
    lineColor: normalizeHexColor(merged.lineColor, "#000000"),
    background: normalizeHexColor(merged.background, "#FFFFFF"),
    flat: Boolean(merged.flat),
  }
}

function estimateMonospaceTextWidth(text: string, fontSize: number): number {
  if (!text) return 0
  return Math.ceil(text.length * fontSize * 0.62)
}

export function scaleBarcodeSvgForRaster(
  svg: string,
  targetWidth: number,
  targetHeight: number,
): string {
  return svg.replace(/<svg\b[^>]*>/, (openTag) => {
    const withWidth = /\bwidth="[^"]*"/.test(openTag)
      ? openTag.replace(/\bwidth="[^"]*"/, `width="${targetWidth}"`)
      : openTag.replace("<svg", `<svg width="${targetWidth}"`)
    return /\bheight="[^"]*"/.test(withWidth)
      ? withWidth.replace(/\bheight="[^"]*"/, `height="${targetHeight}"`)
      : withWidth.replace("<svg", `<svg height="${targetHeight}"`)
  })
}

export function serializeBarcodeSvgModel(model: BarcodeSvgModel): string {
  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${model.width}" height="${model.height}" viewBox="0 0 ${model.width} ${model.height}">`,
  )
  parts.push(`<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="${escapeXml(model.background)}"/>`)

  for (const group of model.groups) {
    parts.push(`<g transform="translate(${group.x}, ${group.y})" fill="${escapeXml(group.fill)}">`)
    for (const rect of group.rects) {
      parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}"/>`)
    }
    if (group.text && group.text.value) {
      parts.push(
        `<text x="${group.text.x}" y="${group.text.y}" font-family="${escapeXml(group.text.fontFamily)}" font-size="${group.text.fontSize}" text-anchor="${group.text.textAnchor}">${escapeXml(group.text.value)}</text>`,
      )
    }
    parts.push("</g>")
  }

  parts.push("</svg>")
  return parts.join("")
}

export function generateBarcode(
  format: BarcodeFormatId,
  rawValue: string,
  styleInput?: Partial<BarcodeStyleOptions>,
): BarcodeRenderResult {
  const validation = normalizeAndValidateBarcodeValue(format, rawValue)
  if (!validation.valid) {
    throw new BarcodeToolError(validation.errorCode, {
      ...(validation.expectedCheckDigit ? { expected: validation.expectedCheckDigit } : {}),
      ...(validation.actualCheckDigit ? { actual: validation.actualCheckDigit } : {}),
    })
  }

  const style = clampStyle(styleInput)
  const compliance = analyzeBarcodeCompliance(style)

  const holder: { encodings?: JsBarcodeEncodingItem[] } = {}
  try {
    JsBarcode(holder, validation.normalizedValue, {
      format: validation.jsBarcodeFormat,
      width: style.barWidth,
      height: style.barHeight,
      displayValue: style.displayValue,
      font: "monospace",
      fontSize: style.fontSize,
      textAlign: style.textAlign,
      textPosition: style.textPosition,
      textMargin: style.textMargin,
      lineColor: style.lineColor,
      background: style.background,
      margin: style.quietZone,
      flat: style.flat,
    })
  } catch {
    throw new BarcodeToolError("encodeFailed")
  }

  const encodings = holder.encodings
  if (!encodings || encodings.length === 0) {
    throw new BarcodeToolError("encodeFailed")
  }

  let totalWidth = 0
  let maxHeight = 0

  interface ComputedEncoding {
    binary: string
    text: string
    barWidth: number
    barHeight: number
    displayValue: boolean
    fontFamily: string
    fontSize: number
    textAlign: "left" | "center" | "right"
    textPosition: "top" | "bottom"
    textMargin: number
    lineColor: string
    marginTop: number
    marginBottom: number
    width: number
    height: number
    barcodePadding: number
  }

  const computed: ComputedEncoding[] = encodings.map((enc) => {
    const opts = enc.options ?? {}
    const barWidth = opts.width ?? style.barWidth
    const barHeight = opts.height ?? style.barHeight
    const displayValue = opts.displayValue ?? style.displayValue
    const fontFamily = opts.font ?? "monospace"
    const fontSize = opts.fontSize ?? style.fontSize
    const textAlign: "left" | "center" | "right" =
      opts.textAlign === "left" || opts.textAlign === "right" ? opts.textAlign : "center"
    const textPosition: "top" | "bottom" = opts.textPosition === "top" ? "top" : "bottom"
    const textMargin = opts.textMargin ?? style.textMargin
    const lineColor = normalizeHexColor(opts.lineColor ?? style.lineColor, style.lineColor)
    const marginTop = opts.marginTop ?? style.quietZone
    const marginBottom = opts.marginBottom ?? style.quietZone
    const text = enc.text ?? ""

    const textWidth = displayValue && text.length > 0 ? estimateMonospaceTextWidth(text, fontSize) : 0
    const barcodeWidth = enc.data.length * barWidth
    const width = Math.ceil(Math.max(textWidth, barcodeWidth))
    const height = Math.ceil(
      barHeight + (displayValue && text.length > 0 ? fontSize + textMargin : 0) + marginTop + marginBottom,
    )

    let barcodePadding = 0
    if (displayValue && barcodeWidth < textWidth) {
      if (textAlign === "center") {
        barcodePadding = Math.floor((textWidth - barcodeWidth) / 2)
      } else if (textAlign === "right") {
        barcodePadding = Math.floor(textWidth - barcodeWidth)
      }
    }

    totalWidth += width
    if (height > maxHeight) maxHeight = height

    return {
      binary: enc.data,
      text,
      barWidth,
      barHeight,
      displayValue,
      fontFamily,
      fontSize,
      textAlign,
      textPosition,
      textMargin,
      lineColor,
      marginTop,
      marginBottom,
      width,
      height,
      barcodePadding,
    }
  })

  const svgWidth = Math.ceil(totalWidth + style.quietZone * 2)
  const svgHeight = Math.ceil(maxHeight)
  const groups: BarcodeSvgGroup[] = []

  let currentX = style.quietZone
  for (const enc of computed) {
    const rects: BarcodeSvgRect[] = []
    const yFrom = enc.textPosition === "top" && enc.displayValue ? enc.fontSize + enc.textMargin : 0

    let run = 0
    for (let b = 0; b < enc.binary.length; b++) {
      if (enc.binary[b] === "1") {
        run++
      } else if (run > 0) {
        const startX = (b - run) * enc.barWidth + enc.barcodePadding
        rects.push({
          x: roundCoord(startX),
          y: roundCoord(yFrom),
          width: roundCoord(run * enc.barWidth),
          height: roundCoord(enc.barHeight),
        })
        run = 0
      }
    }
    if (run > 0) {
      const startX = (enc.binary.length - run) * enc.barWidth + enc.barcodePadding
      rects.push({
        x: roundCoord(startX),
        y: roundCoord(yFrom),
        width: roundCoord(run * enc.barWidth),
        height: roundCoord(enc.barHeight),
      })
    }

    let textNode: BarcodeSvgText | undefined
    if (enc.displayValue && enc.text.length > 0) {
      const textY =
        enc.textPosition === "top"
          ? enc.fontSize
          : enc.barHeight + enc.textMargin + enc.fontSize

      let textX: number
      let textAnchor: "start" | "middle" | "end"
      if (enc.textAlign === "left" || enc.barcodePadding > 0) {
        textX = 0
        textAnchor = "start"
      } else if (enc.textAlign === "right") {
        textX = Math.max(0, enc.width - 1)
        textAnchor = "end"
      } else {
        textX = enc.width / 2
        textAnchor = "middle"
      }

      textNode = {
        x: roundCoord(textX),
        y: roundCoord(textY),
        value: enc.text,
        fontFamily: enc.fontFamily,
        fontSize: enc.fontSize,
        textAnchor,
      }
    }

    groups.push({
      x: roundCoord(currentX),
      y: roundCoord(enc.marginTop),
      fill: enc.lineColor,
      rects,
      ...(textNode ? { text: textNode } : {}),
    })

    currentX += enc.width
  }

  const model: BarcodeSvgModel = {
    width: svgWidth,
    height: svgHeight,
    background: style.background,
    groups,
  }

  const svg = serializeBarcodeSvgModel(model)

  return {
    validation,
    model,
    svg,
    width: svgWidth,
    height: svgHeight,
    compliance,
  }
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Batch parsing, validation, safe filename generation, CSV manifest, and ZIP packaging.
 */
export interface BatchInputRow {
  rowNumber: number
  rawValue: string
  label: string
}

export interface ParsedCsvTable {
  rows: string[][]
  columnCount: number
  suggestedHasHeader: boolean
  suggestedValueCol: number
  suggestedLabelCol: number
}

const VALUE_HEADER_PATTERNS = /^(code|barcode|sku|ean|ean13|upc|isbn|gtin|itf|value|id|条码|条形码|编码|码值|货号)$/i
const LABEL_HEADER_PATTERNS = /^(label|title|name|product|sku_name|desc|description|caption|品名|名称|标题|标签|商品名|备注)$/i

export function parseBatchCsvTable(csvText: string): ParsedCsvTable {
  const parsed = Papa.parse<string[]>(csvText, {
    skipEmptyLines: "greedy",
  })

  const rawRows = parsed.data
    .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : []))
    .filter((row) => row.some((cell) => cell.length > 0))

  if (rawRows.length === 0) {
    return {
      rows: [],
      columnCount: 0,
      suggestedHasHeader: false,
      suggestedValueCol: 0,
      suggestedLabelCol: -1,
    }
  }

  const columnCount = rawRows.reduce((max, row) => Math.max(max, row.length), 0)
  const normalizedRows = rawRows.map((row) => {
    const padded = row.slice()
    while (padded.length < columnCount) padded.push("")
    return padded
  })

  const firstRow = normalizedRows[0]
  let suggestedValueCol = 0
  let suggestedLabelCol = columnCount > 1 ? 1 : -1
  let headerMatchCount = 0

  firstRow.forEach((cell, index) => {
    if (VALUE_HEADER_PATTERNS.test(cell)) {
      suggestedValueCol = index
      headerMatchCount++
    } else if (LABEL_HEADER_PATTERNS.test(cell)) {
      suggestedLabelCol = index
      headerMatchCount++
    }
  })

  if (suggestedLabelCol === suggestedValueCol) {
    suggestedLabelCol = columnCount > 1 ? (suggestedValueCol === 0 ? 1 : 0) : -1
  }

  const suggestedHasHeader = normalizedRows.length > 1 && headerMatchCount > 0

  return {
    rows: normalizedRows,
    columnCount,
    suggestedHasHeader,
    suggestedValueCol,
    suggestedLabelCol,
  }
}

export function extractBatchRowsFromCsv(
  table: ParsedCsvTable,
  options: {
    hasHeader: boolean
    valueCol: number
    labelCol: number
  },
): BatchInputRow[] {
  const startIndex = options.hasHeader ? 1 : 0
  const dataRows = table.rows.slice(startIndex)
  if (dataRows.length > BARCODE_LIMITS.maxBatchRows) {
    throw new BarcodeToolError("batchRowLimit", {
      count: dataRows.length,
      limit: BARCODE_LIMITS.maxBatchRows,
    })
  }

  return dataRows.map((row, idx) => ({
    rowNumber: startIndex + idx + 1,
    rawValue: (row[options.valueCol] ?? "").trim(),
    label:
      options.labelCol >= 0
        ? (row[options.labelCol] ?? "").trim().slice(0, BARCODE_LIMITS.maxLabelLength)
        : "",
  }))
}

export function parseBatchTextLines(text: string): BatchInputRow[] {
  const lines = text.split(/\r?\n/)
  const nonEmpty: Array<{ lineNumber: number; content: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const content = lines[i].trim()
    if (content) {
      nonEmpty.push({ lineNumber: i + 1, content })
    }
  }

  if (nonEmpty.length > BARCODE_LIMITS.maxBatchRows) {
    throw new BarcodeToolError("batchRowLimit", {
      count: nonEmpty.length,
      limit: BARCODE_LIMITS.maxBatchRows,
    })
  }

  return nonEmpty.map(({ lineNumber, content }) => {
    const tabIdx = content.indexOf("\t")
    if (tabIdx >= 0) {
      return {
        rowNumber: lineNumber,
        rawValue: content.slice(0, tabIdx).trim(),
        label: content.slice(tabIdx + 1).trim().slice(0, BARCODE_LIMITS.maxLabelLength),
      }
    }

    // Use PapaParse for single-line comma parsing so quoted labels/values work cleanly
    const parsedLine = Papa.parse<string[]>(content, { delimiter: "," })
    const fields = parsedLine.data[0] ?? [content]
    const rawValue = String(fields[0] ?? "").trim()
    const label = fields
      .slice(1)
      .map((s) => String(s ?? "").trim())
      .filter(Boolean)
      .join(", ")
      .slice(0, BARCODE_LIMITS.maxLabelLength)

    return {
      rowNumber: lineNumber,
      rawValue,
      label,
    }
  })
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export function sanitizeBarcodeFilename(value: string, fallback = "barcode"): string {
  const stripped = value
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/\.+/g, ".")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 64)

  const base = stripped || fallback
  if (WINDOWS_RESERVED_NAMES.test(base)) {
    return `barcode-${base}`
  }
  return base
}

export interface BatchEvaluatedItem {
  id: string
  rowNumber: number
  rawValue: string
  label: string
  validation: BarcodeValidationResult
  rendered?: BarcodeRenderResult
  filenameBase: string
}

export interface BatchEvaluationResult {
  items: BatchEvaluatedItem[]
  validItems: BatchEvaluatedItem[]
  validCount: number
  invalidCount: number
}

export function evaluateBatchRows(
  rows: readonly BatchInputRow[],
  format: BarcodeFormatId,
  styleInput?: Partial<BarcodeStyleOptions>,
): BatchEvaluationResult {
  if (rows.length > BARCODE_LIMITS.maxBatchRows) {
    throw new BarcodeToolError("batchRowLimit", {
      count: rows.length,
      limit: BARCODE_LIMITS.maxBatchRows,
    })
  }

  const usedNames = new Map<string, number>()
  const items: BatchEvaluatedItem[] = []
  const validItems: BatchEvaluatedItem[] = []

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const validation = normalizeAndValidateBarcodeValue(format, row.rawValue)
    let rendered: BarcodeRenderResult | undefined
    let finalValidation: BarcodeValidationResult = validation

    if (validation.valid) {
      try {
        rendered = generateBarcode(format, row.rawValue, styleInput)
      } catch (err) {
        finalValidation = {
          valid: false,
          format,
          rawValue: row.rawValue,
          errorCode: err instanceof BarcodeToolError ? err.code : "encodeFailed",
        }
      }
    }

    const baseCandidate = sanitizeBarcodeFilename(
      finalValidation.valid ? finalValidation.encodedValue : row.rawValue,
      `row-${row.rowNumber}`,
    )
    const lowerKey = baseCandidate.toLowerCase()
    const seen = usedNames.get(lowerKey) ?? 0
    usedNames.set(lowerKey, seen + 1)
    const filenameBase = seen === 0 ? baseCandidate : `${baseCandidate}-${seen + 1}`

    const item: BatchEvaluatedItem = {
      id: `row-${row.rowNumber}-${i}`,
      rowNumber: row.rowNumber,
      rawValue: row.rawValue,
      label: row.label,
      validation: finalValidation,
      ...(rendered ? { rendered } : {}),
      filenameBase,
    }

    items.push(item)
    if (item.validation.valid && item.rendered) {
      validItems.push(item)
    }
  }

  return {
    items,
    validItems,
    validCount: validItems.length,
    invalidCount: items.length - validItems.length,
  }
}

/**
 * RFC-4180 CSV cell escaping with formula-injection protection (OWASP CSV Injection).
 */
export function escapeCsvFormulaCell(value: string): string {
  const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function buildBatchManifestCsv(
  items: readonly BatchEvaluatedItem[],
  format: BarcodeFormatId,
  extension: "svg" | "png",
): string {
  const header = "row,status,format,input_value,encoded_value,check_digit,label,filename,error"
  const lines = [header]

  for (const item of items) {
    const valid = item.validation.valid && Boolean(item.rendered)
    const cells = [
      String(item.rowNumber),
      valid ? "valid" : "invalid",
      format,
      item.rawValue,
      item.validation.valid ? item.validation.encodedValue : "",
      item.validation.valid ? item.validation.checkDigit ?? "" : "",
      item.label,
      valid ? `${item.filenameBase}.${extension}` : "",
      item.validation.valid ? "" : item.validation.errorCode,
    ]
    lines.push(cells.map(escapeCsvFormulaCell).join(","))
  }

  return `\uFEFF${lines.join("\r\n")}`
}

export async function buildBatchSvgZip(
  items: readonly BatchEvaluatedItem[],
  format: BarcodeFormatId,
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ bytes: Uint8Array<ArrayBuffer>; count: number }> {
  const validItems = items.filter((item) => item.validation.valid && item.rendered)
  if (validItems.length === 0) {
    throw new BarcodeToolError("batchEmpty")
  }

  const encoder = new TextEncoder()
  const sources: ZipSource[] = []
  let totalBytes = 0

  for (let i = 0; i < validItems.length; i++) {
    if (options.signal?.aborted) {
      throw new BarcodeToolError("cancelled")
    }
    const item = validItems[i]
    const encoded = encoder.encode(item.rendered!.svg)
    const buf = new Uint8Array(new ArrayBuffer(encoded.byteLength))
    buf.set(encoded)
    totalBytes += buf.byteLength
    if (totalBytes > BARCODE_LIMITS.maxBatchZipBytes) {
      throw new BarcodeToolError("zipSizeLimit")
    }
    sources.push({ name: `${item.filenameBase}.svg`, data: buf })
  }

  const manifestEncoded = encoder.encode(buildBatchManifestCsv(items, format, "svg"))
  const manifestBuf = new Uint8Array(new ArrayBuffer(manifestEncoded.byteLength))
  manifestBuf.set(manifestEncoded)
  sources.push({ name: "manifest.csv", data: manifestBuf })

  const bytes = await createZip(sources, {
    level: 6,
    signal: options.signal,
    onProgress: (done) => options.onProgress?.(done, sources.length),
  })

  return { bytes, count: validItems.length }
}

/**
 * A4 Label Sheet Pagination & Export (SVG & Printable HTML).
 */
export interface A4GridConfig {
  columns: A4LabelColumns
  rowsPerPage: number
  perPage: number
  pageWidthMm: number
  pageHeightMm: number
  marginMm: number
  gapMm: number
}

export function getA4GridConfig(columns: A4LabelColumns): A4GridConfig {
  const rowsPerPage = columns === 2 ? 7 : columns === 3 ? 8 : 10
  return {
    columns,
    rowsPerPage,
    perPage: columns * rowsPerPage,
    pageWidthMm: 210,
    pageHeightMm: 297,
    marginMm: 10,
    gapMm: 4,
  }
}

export function paginateBatchItemsForA4(
  validItems: readonly BatchEvaluatedItem[],
  columns: A4LabelColumns,
): BatchEvaluatedItem[][] {
  const { perPage } = getA4GridConfig(columns)
  if (validItems.length === 0) return []
  const pages: BatchEvaluatedItem[][] = []
  for (let i = 0; i < validItems.length; i += perPage) {
    pages.push(validItems.slice(i, i + perPage))
  }
  return pages
}

export function buildA4PageSvg(
  pageItems: readonly BatchEvaluatedItem[],
  columns: A4LabelColumns,
  showCutGuides = true,
): string {
  const cfg = getA4GridConfig(columns)
  // 10 units per mm => 2100 x 2970 viewBox
  const scale = 10
  const pageW = cfg.pageWidthMm * scale
  const pageH = cfg.pageHeightMm * scale
  const margin = cfg.marginMm * scale
  const gap = cfg.gapMm * scale
  const cellW = (pageW - margin * 2 - gap * (cfg.columns - 1)) / cfg.columns
  const cellH = (pageH - margin * 2 - gap * (cfg.rowsPerPage - 1)) / cfg.rowsPerPage

  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${cfg.pageWidthMm}mm" height="${cfg.pageHeightMm}mm" viewBox="0 0 ${pageW} ${pageH}">`,
  )
  parts.push(`<rect x="0" y="0" width="${pageW}" height="${pageH}" fill="#FFFFFF"/>`)

  pageItems.forEach((item, index) => {
    if (!item.rendered) return
    const col = index % cfg.columns
    const row = Math.floor(index / cfg.columns)
    if (row >= cfg.rowsPerPage) return

    const cellX = roundCoord(margin + col * (cellW + gap))
    const cellY = roundCoord(margin + row * (cellH + gap))

    if (showCutGuides) {
      parts.push(
        `<rect x="${cellX}" y="${cellY}" width="${roundCoord(cellW)}" height="${roundCoord(cellH)}" fill="#FFFFFF" stroke="#D1D5DB" stroke-width="2" stroke-dasharray="10 8" rx="8"/>`,
      )
    }

    const padX = 24
    const padTop = item.label ? 54 : 24
    const padBottom = 20

    if (item.label) {
      const truncated = item.label.length > 34 ? `${item.label.slice(0, 33)}…` : item.label
      parts.push(
        `<text x="${roundCoord(cellX + cellW / 2)}" y="${roundCoord(cellY + 38)}" font-family="sans-serif" font-size="24" font-weight="600" fill="#111827" text-anchor="middle">${escapeXml(truncated)}</text>`,
      )
    }

    const availW = Math.max(40, cellW - padX * 2)
    const availH = Math.max(40, cellH - padTop - padBottom)
    const model = item.rendered.model
    const fitScale = Math.min(availW / Math.max(1, model.width), availH / Math.max(1, model.height))
    const drawW = model.width * fitScale
    const drawH = model.height * fitScale
    const offsetX = roundCoord(cellX + (cellW - drawW) / 2)
    const offsetY = roundCoord(cellY + padTop + (availH - drawH) / 2)

    const safeScale = Math.round(fitScale * 10000) / 10000
    parts.push(`<g transform="translate(${offsetX}, ${offsetY}) scale(${safeScale})">`)
    parts.push(`<rect x="0" y="0" width="${model.width}" height="${model.height}" fill="${escapeXml(model.background)}"/>`)
    for (const group of model.groups) {
      parts.push(`<g transform="translate(${group.x}, ${group.y})" fill="${escapeXml(group.fill)}">`)
      for (const rect of group.rects) {
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}"/>`)
      }
      if (group.text && group.text.value) {
        parts.push(
          `<text x="${group.text.x}" y="${group.text.y}" font-family="${escapeXml(group.text.fontFamily)}" font-size="${group.text.fontSize}" text-anchor="${group.text.textAnchor}">${escapeXml(group.text.value)}</text>`,
        )
      }
      parts.push("</g>")
    }
    parts.push("</g>")
  })

  parts.push("</svg>")
  return parts.join("")
}

export function buildA4PrintableHtml(
  validItems: readonly BatchEvaluatedItem[],
  columns: A4LabelColumns,
  options: { title?: string; showCutGuides?: boolean } = {},
): string {
  const pages = paginateBatchItemsForA4(validItems, columns)
  const title = escapeXml(options.title ?? "A4 Barcode Labels")
  const showCutGuides = options.showCutGuides ?? true

  const pageSections = pages
    .map((pageItems, idx) => {
      const svg = buildA4PageSvg(pageItems, columns, showCutGuides)
      return `<section class="sheet" aria-label="Page ${idx + 1}">${svg}</section>`
    })
    .join("\n")

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 16px; background: #f3f4f6; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; gap: 16px; }
  .sheet { width: 210mm; height: 297mm; background: #ffffff; box-shadow: 0 2px 12px rgba(0,0,0,0.12); page-break-after: always; break-after: page; overflow: hidden; }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  .sheet svg { display: block; width: 210mm; height: 297mm; }
  @media print {
    body { padding: 0; background: #ffffff; gap: 0; }
    .sheet { box-shadow: none; margin: 0; }
  }
</style>
</head>
<body>
${pageSections}
</body>
</html>`
}

export const BATCH_SAMPLE_TEXT = `6901234567892,Matcha Green Tea 250g
6901234567885,Oolong Loose Leaf 150g
6901234567878,Roasted Hoji Tea 100g
6901234567861,Ceramic Whisk Set
6901234567854,Bamboo Tea Scoop
6901234567847,Cold Brew Bottle 500ml`

export const BATCH_SAMPLE_CODE128_TEXT = `SKU-2026-001,Matcha Tin 100g
SKU-2026-002,Sencha Pack 200g
SKU-2026-003,Ceramic Chawan Bowl
SKU-2026-004,Bamboo Whisk Chasen
SKU-2026-005,Stainless Sifter
SKU-2026-006,Gift Box Set`

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
