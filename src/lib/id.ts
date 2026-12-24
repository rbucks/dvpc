import crypto from "crypto";

export function newId(prefix?: string): string {
  const raw = crypto.randomBytes(12).toString("hex");
  return prefix ? `${prefix}_${raw}` : raw;
}

export function newToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString("base64url");
}
