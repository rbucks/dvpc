import { randomBytes } from "crypto";
import net from "net";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, expect, inject, vi } from "vitest";

// Drop anything inherited from the shell that could reach a real service.
for (const key of Object.keys(process.env)) {
  if (
    /^(DATABASE_|POSTGRES_|PG|RESEND_|TWILIO_|BLOB_|VERCEL|BETTER_AUTH_|OTP_|TENANT_|DEFAULT_TENANT|SEED_|NEXT_PUBLIC_)/.test(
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
  VERCEL_BLOB_RETRIES: "0",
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
  emailKeys: [] as (string | undefined)[],
  emailMode: "ok" as "ok" | "error" | "throw",
  emailGate: null as Promise<void> | null,
  blockedHosts: [] as string[],
  afterAnswer: [] as (() => Promise<void>)[],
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

// Next runs these once the answer has gone out. In tests, `authRequest` does.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => void state.afterAnswer.push(task),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (msg: SentEmail, options?: { idempotencyKey?: string }) => {
        state.outbox.push(msg);
        state.emailKeys.push(options?.idempotencyKey);
        await state.emailGate;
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

// The stub above only covers the built-in fetch. Packages that bring their own HTTP
// client, such as @vercel/blob, still have to open a socket, so refuse any that leaves
// this machine, and fail the test even if the code under test hides the error.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = (Array.isArray(args[0]) ? args[0][0] : args[0]) as
    | { host?: string; path?: string }
    | number
    | string;
  const host =
    typeof first === "object" ? first.host : typeof args[1] === "string" ? args[1] : undefined;
  if (host && !["127.0.0.1", "localhost", "::1"].includes(host)) {
    state.blockedHosts.push(host);
    throw new Error(`Network access is blocked in tests: ${host}`);
  }
  return Reflect.apply(connect, this, args);
} as typeof connect;

afterEach(() => {
  expect(state.blockedHosts.splice(0), "real network calls").toEqual([]);
});

beforeEach(() => {
  state.requestHeaders = new Headers();
  state.outbox.length = 0;
  state.emailKeys.length = 0;
  state.emailMode = "ok";
  state.emailGate = null;
  state.afterAnswer.length = 0;
});

afterAll(async () => {
  const { pool } = await import("@/db");
  await pool.end();
});
