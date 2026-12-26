import crypto from "crypto";
import { codeSecret } from "@/lib/settings";

/**
 * Normalizes a phone number string to E.164 format.
 * Supports 10-digit US/North America numbers (defaults to +1), 11-digit starting with 1,
 * and explicit international numbers starting with +.
 */
export function normalizePhoneToE164(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Preserve leading '+' if present, strip all other non-digits
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (hasPlus) {
    if (digits.startsWith("1")) return normalizePhoneToE164(digits);
    // E.164 allows 7 to 15 digits after +, cannot start with 0
    if (/^[1-9]\d{6,14}$/.test(digits)) {
      return `+${digits}`;
    }
    return null;
  }

  if (digits.length === 10) {
    // Basic North American sanity check (area code cannot start with 0 or 1)
    if (/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
      return `+1${digits}`;
    }
    return null;
  }

  if (digits.length === 11 && digits.startsWith("1")) {
    const rest = digits.slice(1);
    if (/^[2-9]\d{2}[2-9]\d{6}$/.test(rest)) {
      return `+1${rest}`;
    }
    return null;
  }

  return null;
}

/** Reads an optional phone field. An empty one means no number. */
export function parseOptionalPhone(raw: unknown): { number: string | null } | { error: string } {
  if (raw === null || (typeof raw === "string" && !raw.trim())) return { number: null };
  const number = typeof raw === "string" ? normalizePhoneToE164(raw) : null;
  return number
    ? { number }
    : {
        error:
          "That phone number doesn't look right. Enter 10 digits, or + and the country code for a number outside the US. You can also leave it empty.",
      };
}

export function formatPhoneDisplay(e164: string | null | undefined): string {
  if (!e164) return "";
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  if (m) {
    return `(${m[1]}) ${m[2]}-${m[3]}`;
  }
  return e164;
}

export function generateOtpCode(): string {
  const n = crypto.randomInt(0, 1_000_000);
  return String(n).padStart(6, "0");
}

export function hashOtpCode(
  userId: string,
  phoneE164: string,
  code: string
): string {
  return crypto
    .createHmac("sha256", codeSecret())
    .update(`${userId}:${phoneE164}:${code}`)
    .digest("hex");
}

export function verifyOtpHash(
  userId: string,
  phoneE164: string,
  code: string,
  expectedHash: string
): boolean {
  const computed = hashOtpCode(userId, phoneE164, code);
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(expectedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Stored in place of a code's hash once we know its text was never sent. Matches no code. */
export const CODE_NOT_SENT = "";

export const OTP_EXPIRY_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

/**
 * Formats the SMS OTP verification message using the resolved tenant's display name,
 * falling back to neutral "Pitch Competition" when unscoped.
 */
export function formatOtpSmsBody(
  tenantName: string | null | undefined,
  code: string,
  expiryMinutes = OTP_EXPIRY_MINUTES
): string {
  const brand = tenantName?.trim() || "Pitch Competition";
  return `Your ${brand} verification code is ${code}. It expires in ${expiryMinutes} minutes.`;
}
