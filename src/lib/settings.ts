import { isLocal } from "@/lib/local";

/** Settings that every deployment needs, previews included. */
const REQUIRED = {
  DATABASE_URL: () => process.env.DATABASE_URL,
  BETTER_AUTH_SECRET: () => process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: () => process.env.BETTER_AUTH_URL,
  // The build writes this one into the code, so it is the value from build time.
  NEXT_PUBLIC_APP_URL: () => process.env.NEXT_PUBLIC_APP_URL,
};
type Required = keyof typeof REQUIRED;

/** `openssl rand -hex 32` gives 64 characters. */
const MIN_SECRET_LENGTH = 32;
/**
 * Everything this repo prints as a secret, now or in an earlier version, matches this. So
 * does a long run of one character or of the digits in order. A random secret does not.
 * settings.test.ts fails if the repo gets a secret that would be accepted.
 */
const PRINTED = /dev-insecure|local-only|test-only|0123456789|(.)\1{9}/i;
const isWeak = (secret: string) => secret.length < MIN_SECRET_LENGTH || PRINTED.test(secret);

/** `next build` loads the routes but serves nobody, so it may run without the settings. */
const isBuilding = () => process.env.NEXT_PHASE === "phase-production-build";

/** What is wrong with the settings, by name and never by value. */
export function settingsProblems(): string[] {
  if (isLocal() || isBuilding()) return [];
  const problems = Object.entries(REQUIRED)
    .filter(([, read]) => !read()?.trim())
    .map(([name]) => `${name} is not set.`);
  for (const name of ["BETTER_AUTH_SECRET", "OTP_SECRET"] as const) {
    const value = process.env[name]?.trim();
    if (value && isWeak(value)) {
      problems.push(`${name} is too easy to guess. Make one with: openssl rand -hex 32`);
    }
  }
  return problems;
}

/** Stops with the names of any missing settings. Run when the server starts. */
export function checkSettings(): void {
  const problems = settingsProblems();
  if (problems.length) {
    throw new Error(`[settings] The app cannot run. ${problems.join(" ")}`);
  }
}

/** A required setting. The default is used only on a developer's machine and in tests. */
export function setting(name: Required, localDefault: string): string {
  const value = REQUIRED[name]()?.trim();
  if (value) return value;
  if (isLocal()) return localDefault;
  // Thrown away with the build. Random, so it could never sign anything guessable.
  if (isBuilding()) return `${localDefault}#${globalThis.crypto.randomUUID()}`;
  throw new Error(`[settings] ${name} is not set.`);
}

export const authSecret = () => setting("BETTER_AUTH_SECRET", "local-only-secret-0123456789abcdef");

/** Signs phone codes and votes. */
export const codeSecret = () => process.env.OTP_SECRET?.trim() || authSecret();

export const appUrl = () => setting("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
