import { randomBytes } from "crypto";
import { Client } from "pg";
import { afterAll, beforeEach, inject, vi } from "vitest";

// Drop anything inherited from the shell that could reach a real service.
for (const key of Object.keys(process.env)) {
  if (
    /^(DATABASE_|POSTGRES_|PG|RESEND_|TWILIO_|BLOB_|BETTER_AUTH_|OTP_|TENANT_|DEFAULT_TENANT|SEED_|NEXT_PUBLIC_)/.test(
      key
    )
  ) {
    delete process.env[key];
  }
}

export const BASE_URL = "https://www.4cdpitch.com";
const dbName = `dvpc_test_${randomBytes(6).toString("hex")}`;
const port = inject("pgPort");

Object.assign(process.env, {
  // better-auth turns its origin checks off when NODE_ENV is "test" or TEST is set,
  // and vitest sets both.
  NODE_ENV: "development",
  DATABASE_URL: `postgresql://postgres@127.0.0.1:${port}/${dbName}`,
  BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdef0123456789",
  BETTER_AUTH_URL: BASE_URL,
  NEXT_PUBLIC_APP_URL: BASE_URL,
  RESEND_API_KEY: "test-stubbed",
});

delete process.env.TEST;

const admin = new Client(`postgresql://postgres@127.0.0.1:${port}/postgres`);
await admin.connect();
await admin.query(`CREATE DATABASE ${dbName} TEMPLATE dvpc_test_template`);
await admin.end();

export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const state = vi.hoisted(() => ({
  requestHeaders: new Headers(),
  outbox: [] as { to: string; subject: string; text: string; html: string }[],
  emailMode: "ok" as "ok" | "error" | "throw",
}));
(globalThis as unknown as { __testState: typeof state }).__testState = state;

vi.mock("next/headers", () => ({
  headers: async () => state.requestHeaders,
  cookies: async () => ({
    get(name: string) {
      const raw = state.requestHeaders.get("cookie") ?? "";
      for (const part of raw.split(/;\s*/)) {
        const i = part.indexOf("=");
        if (part.slice(0, i) === name) {
          return { name, value: decodeURIComponent(part.slice(i + 1)) };
        }
      }
      return undefined;
    },
  }),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (msg: SentEmail) => {
        state.outbox.push(msg);
        if (state.emailMode === "throw") {
          throw new Error(`network down while sending: ${msg.text}`);
        }
        if (state.emailMode === "error") {
          return { error: { message: `rejected: ${msg.text}` } };
        }
        return { data: { id: "stub" }, error: null };
      },
    };
  },
}));

vi.stubGlobal("fetch", async (input: unknown) => {
  throw new Error(`Network access is blocked in tests: ${String(input)}`);
});

beforeEach(() => {
  state.requestHeaders = new Headers();
  state.outbox.length = 0;
  state.emailMode = "ok";
});

afterAll(async () => {
  const { pool } = await import("@/db");
  await pool.end();
});
