import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appUrl, authSecret, checkSettings, codeSecret, setting } from "@/lib/settings";
import { register } from "@/instrumentation";

const GOOD: Record<string, string> = {
  DATABASE_URL: "postgresql://user:DBPASS@db.example/app",
  BETTER_AUTH_SECRET: "a".repeat(20) + "0123456789abcdef0123",
  BETTER_AUTH_URL: "https://www.example.edu",
  NEXT_PUBLIC_APP_URL: "https://www.example.edu",
  OTP_SECRET: "b".repeat(40),
};
const DEPLOYED = [
  { NODE_ENV: "production", VERCEL_ENV: "" },
  { NODE_ENV: "production", VERCEL_ENV: "production" },
  { NODE_ENV: "production", VERCEL_ENV: "preview" },
  { NODE_ENV: "development", VERCEL_ENV: "preview" },
  { NODE_ENV: "", VERCEL_ENV: "" },
];
const set = (values: Record<string, string>) =>
  Object.entries(values).forEach(([k, v]) => vi.stubEnv(k, v));

beforeEach(() => set({ ...GOOD, NEXT_PHASE: "", NEXT_RUNTIME: "nodejs" }));
afterEach(() => vi.unstubAllEnvs());

describe.each(DEPLOYED)("deployed as %o", (env) => {
  beforeEach(() => set(env));

  it("control: starts when everything is set", async () => {
    await expect(register()).resolves.toBeUndefined();
  });

  it.each(["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "NEXT_PUBLIC_APP_URL"] as const)(
    "refuses to start without %s and names only that",
    async (name) => {
      for (const empty of ["", "  "]) {
        vi.stubEnv(name, empty);
        const error = await register().then(() => null, (e: Error) => e);
        expect(error?.message).toContain(`${name} is not set`);
        expect(error?.message.match(/is not set/g)).toHaveLength(1);
        for (const value of Object.values(GOOD)) expect(error?.message).not.toContain(value);
        expect(() => setting(name, "a default")).toThrow(name);
      }
    }
  );

  it("never signs with a default", () => {
    set({ BETTER_AUTH_SECRET: "", OTP_SECRET: "" });
    expect(authSecret).toThrow("BETTER_AUTH_SECRET");
    expect(codeSecret).toThrow("BETTER_AUTH_SECRET");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(appUrl).toThrow("NEXT_PUBLIC_APP_URL");
  });

  it.each(["short", "dev-insecure-better-auth-secret-32chars"])("refuses the secret %s", (weak) => {
    for (const name of ["BETTER_AUTH_SECRET", "OTP_SECRET"]) {
      set({ ...GOOD, [name]: weak });
      expect(checkSettings).toThrow(`${name} is too easy to guess`);
      expect(checkSettings).not.toThrow(weak);
    }
  });

  it("signs codes with the auth secret when OTP_SECRET is missing", () => {
    vi.stubEnv("OTP_SECRET", "");
    expect(checkSettings).not.toThrow();
    expect(codeSecret()).toBe(GOOD.BETTER_AUTH_SECRET);
  });
});

it("lets a build run without settings, but with secrets nobody can guess", () => {
  set({ NODE_ENV: "production", BETTER_AUTH_SECRET: "", NEXT_PHASE: "phase-production-build" });
  expect(checkSettings).not.toThrow();
  expect(authSecret()).not.toBe(authSecret());
});

it.each(["development", "test"])("keeps working without settings on a developer's machine (%s)", (env) => {
  set({ NODE_ENV: env, VERCEL_ENV: "", ...Object.fromEntries(Object.keys(GOOD).map((k) => [k, ""])) });
  expect(checkSettings).not.toThrow();
  expect(authSecret()).toMatch(/^local-only/);
  expect(appUrl()).toBe("http://localhost:3000");
});

it("no other file has a default for a secret, or reads one directly", () => {
  const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !/test/.test(f) && f !== path.join("lib", "settings.ts")
  );
  const hits = files.filter((f) =>
    /process\.env\.(DATABASE_URL|BETTER_AUTH_SECRET|BETTER_AUTH_URL|OTP_SECRET)|dev-insecure/.test(
      fs.readFileSync(path.join("src", f), "utf8")
    )
  );
  expect(hits).toEqual([]);
});
