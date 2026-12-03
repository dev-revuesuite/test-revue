import { describe, expect, it } from "vitest"

import {
  decodeTokenHash,
  formatGuestQcCookieValue,
  generateGuestQcToken,
  guestQcTokenHashesEqual,
  hashGuestQcToken,
  hashGuestQcTokenHex,
  parseGuestQcCookieValue,
} from "@/lib/guest-qc-token"

describe("guest-qc-token", () => {
  it("generates 256-bit tokens and hashes them", () => {
    const token = generateGuestQcToken()
    expect(token.length).toBeGreaterThanOrEqual(43)
    const hash = hashGuestQcToken(token)
    expect(hash).toHaveLength(32)
    expect(hash.equals(hashGuestQcToken(token))).toBe(true)
    expect(hash.equals(hashGuestQcToken(token + "x"))).toBe(false)
  })

  it("stores and decodes hex token hashes (PostgREST-safe)", () => {
    const token = "probe-token"
    const hex = hashGuestQcTokenHex(token)
    expect(hex).toHaveLength(64)
    const decoded = decodeTokenHash(hex)
    expect(decoded).not.toBeNull()
    expect(guestQcTokenHashesEqual(decoded!, hashGuestQcToken(token))).toBe(true)

    // Legacy bytea readback of ascii(hex) still verifies.
    const legacy = `\\x${Buffer.from(hex, "utf8").toString("hex")}`
    const legacyDecoded = decodeTokenHash(legacy)
    expect(legacyDecoded).not.toBeNull()
    expect(guestQcTokenHashesEqual(legacyDecoded!, hashGuestQcToken(token))).toBe(
      true
    )
  })

  it("parses cookie values only with matching uuid shape", () => {
    const id4 = "11111111-1111-4111-8111-111111111111"
    const token = generateGuestQcToken()
    const raw = formatGuestQcCookieValue(id4, token)
    expect(parseGuestQcCookieValue(raw)).toEqual({ guestId: id4, token })
    expect(parseGuestQcCookieValue(token)).toBeNull()
    expect(parseGuestQcCookieValue(`${id4}.${token}.extra`)).toBeNull()
  })
})
