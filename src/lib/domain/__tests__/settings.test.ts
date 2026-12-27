import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appUrl, authSecret, checkSettings, codeSecret, setting } from "@/lib/settings";
import { register } from "@/instrumentation";

const GOOD: Record<string, string> = {
  DATABASE_URL: "postgresql://user:DBPASS@db.example/app",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: "https://www.example.edu",
  NEXT_PUBLIC_APP_URL: "https://www.example.edu",
  OTP_SECRET: randomBytes(32).toString("hex"),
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

  it.each([
    "short",
    "dev-insecure-better-auth-secret-32chars",
    "dev-insecure-otp-secret-change-in-production",
    "local-only-secret-0123456789abcdef",
    "test-only-secret-0123456789abcdef0123456789",
    "b".repeat(40),
    "a".repeat(20) + "0123456789abcdef0123",
  ])("refuses the secret %s", (weak) => {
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

it("refuses every secret printed in this repo", () => {
  set({ NODE_ENV: "production", VERCEL_ENV: "production" });
  const files = [
    ...fs.readdirSync(".").filter((f) => /\.(md|json|ts|mjs)$/.test(f)),
    ...(fs.readdirSync("src", { recursive: true }) as string[])
      .filter((f) => /\.(tsx?|cjs)$/.test(f))
      .map((f) => path.join("src", f)),
  ];
  // Long values without spaces, on a line that is about a secret.
  const printed = files.flatMap((file) =>
    fs.readFileSync(file, "utf8").split("\n")
      .filter((line) => /secret/i.test(line))
      .flatMap((line) => [...line.matchAll(/["'`=]([\w+/=-]{32,})(?=["'`\s]|$)/g)])
      .map(([, value]) => ({ file, value }))
  );
  expect(printed.map((p) => p.file)).toEqual(
    expect.arrayContaining([path.join("src", "lib", "settings.ts"), path.join("src", "test", "setup.ts")])
  );
  for (const { file, value } of printed) {
    set({ BETTER_AUTH_SECRET: value });
    expect(checkSettings, `the secret in ${file}`).toThrow("too easy to guess");
  }
});

it("no other file has a default for a secret, or reads one directly", () => {
  const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !/test/.test(f) && f !== path.join("lib", "settings.ts")
  );
  // The owner's commands take the database only from the command line. The settings would fall back to a local one.
  const ownerCli = path.join("db", "owner-cli.ts");
  const allowed = "  databaseUrl: process.env.DATABASE_URL,\n";
  const text = (f: string) => fs.readFileSync(path.join("src", f), "utf8");
  expect(text(ownerCli)).toContain(allowed);
  const hits = files.filter((f) =>
    /process\.env\.(DATABASE_URL|BETTER_AUTH_SECRET|BETTER_AUTH_URL|OTP_SECRET)|dev-insecure/.test(
      f === ownerCli ? text(f).replace(allowed, "") : text(f)
    )
  );
  expect(hits).toEqual([]);
});
