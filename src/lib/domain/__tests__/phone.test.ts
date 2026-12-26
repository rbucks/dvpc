import { describe, it, expect } from "vitest";
import {
  normalizePhoneToE164,
  formatPhoneDisplay,
  formatOtpSmsBody,
  generateOtpCode,
  hashOtpCode,
  verifyOtpHash,
} from "../phone";

describe("phone normalization and OTP hashing", () => {
  it("normalizes 10-digit US numbers to E.164", () => {
    expect(normalizePhoneToE164("(925) 555-0199")).toBe("+19255550199");
    expect(normalizePhoneToE164("925.555.0199")).toBe("+19255550199");
    expect(normalizePhoneToE164("1-925-555-0199")).toBe("+19255550199");
  });

  it("supports explicit international E.164 numbers", () => {
    expect(normalizePhoneToE164("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhoneToE164("+525512345678")).toBe("+525512345678");
  });

  it("rejects invalid phone numbers", () => {
    expect(normalizePhoneToE164("12345")).toBeNull();
    expect(normalizePhoneToE164("000-000-0000")).toBeNull();
    expect(normalizePhoneToE164("")).toBeNull();
    expect(normalizePhoneToE164("+1 555 0199")).toBeNull();
    expect(normalizePhoneToE164("+1 (925) 555-0199")).toBe("+19255550199");
  });

  it("formats US E.164 numbers cleanly", () => {
    expect(formatPhoneDisplay("+19255550199")).toBe("(925) 555-0199");
    expect(formatPhoneDisplay("+442079460958")).toBe("+442079460958");
  });

  it("generates 6-digit OTPs and verifies constant-time HMAC hashes", () => {
    const code = generateOtpCode();
    expect(code).toMatch(/^\d{6}$/);
    const hash = hashOtpCode("user_1", "+19255550199", code);
    expect(verifyOtpHash("user_1", "+19255550199", code, hash)).toBe(true);
    expect(verifyOtpHash("user_1", "+19255550199", "000000", hash)).toBe(
      code === "000000"
    );
    expect(verifyOtpHash("user_2", "+19255550199", code, hash)).toBe(false);
  });

  it("formats tenant-branded SMS OTP copy with neutral fallback when unscoped", () => {
    expect(formatOtpSmsBody("Sierra Valley College Pitch", "482910", 10)).toBe(
      "Your Sierra Valley College Pitch verification code is 482910. It expires in 10 minutes."
    );
    expect(formatOtpSmsBody(null, "123456", 10)).toBe(
      "Your Pitch Competition verification code is 123456. It expires in 10 minutes."
    );
    expect(formatOtpSmsBody("   ", "654321", 5)).toBe(
      "Your Pitch Competition verification code is 654321. It expires in 5 minutes."
    );
  });
});
