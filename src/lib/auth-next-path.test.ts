import { describe, expect, it } from "vitest"

import { isGuestTryNextPath, sanitizeAuthNextPath } from "@/lib/auth-next-path"

describe("auth-next-path", () => {
  it("allows only guest try resume paths", () => {
    const id = "11111111-1111-4111-8111-111111111111"
    expect(sanitizeAuthNextPath(`/try/${id}`)).toBe(`/try/${id}`)
    expect(isGuestTryNextPath(`/try/${id}`)).toBe(true)
    expect(sanitizeAuthNextPath("/studio?x=1")).toBe("/studio")
    expect(sanitizeAuthNextPath("https://evil.example/phish")).toBe("/studio")
    expect(sanitizeAuthNextPath("/onboarding")).toBe("/studio")
  })
})
