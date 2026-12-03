import { describe, expect, it } from "vitest"

import {
  assertGuestImageFileMeta,
  assertGuestImageMagicBytes,
  sanitizeGuestFileName,
} from "@/lib/guest-qc-file"

describe("guest-qc-file", () => {
  it("sanitizes file names and blocks traversal", () => {
    expect(sanitizeGuestFileName("../../etc/passwd.png")).toBe("passwd.png")
    expect(sanitizeGuestFileName("my creative (1).JPG")).toBe("my creative (1).JPG")
  })

  it("turns storage-unsafe names into valid keys instead of failing", () => {
    expect(sanitizeGuestFileName("banner [final].png")).toBe("banner _final_.png")
    expect(sanitizeGuestFileName("ad..v2.png")).toBe("ad.v2.png")
    const long = sanitizeGuestFileName(`${"a".repeat(300)}.webp`)
    expect(long).toHaveLength(180)
    expect(long.endsWith(".webp")).toBe(true)
  })

  it("accepts image meta and rejects pdf/mime mismatch", () => {
    expect(
      assertGuestImageFileMeta({
        fileName: "hero.png",
        mimeType: "image/png",
        byteSize: 1200,
      }).mimeType
    ).toBe("image/png")

    expect(() =>
      assertGuestImageFileMeta({
        fileName: "doc.pdf",
        mimeType: "application/pdf",
        byteSize: 1200,
      })
    ).toThrow(/Images only|PNG, JPG, or WebP/i)

    expect(() =>
      assertGuestImageFileMeta({
        fileName: "hero.png",
        mimeType: "image/jpeg",
        byteSize: 1200,
      })
    ).toThrow(/does not match/i)
  })

  it("detects magic bytes and rejects pdf", () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ])
    expect(assertGuestImageMagicBytes(png)).toBe("image/png")

    const pdf = Buffer.from("%PDF-1.7 rest")
    expect(() => assertGuestImageMagicBytes(pdf)).toThrow(/PDF/i)
  })
})
