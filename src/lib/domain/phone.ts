import crypto from "crypto";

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

function getOtpSecret(): string {
  return (
    process.env.OTP_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "dev-insecure-otp-secret-change-in-production"
  );
}

export function hashOtpCode(
  userId: string,
  phoneE164: string,
  code: string
): string {
  return crypto
    .createHmac("sha256", getOtpSecret())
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
