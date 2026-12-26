import { AsyncLocalStorage } from "node:async_hooks";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { ReactElement } from "react";
import { db } from "@/db";
import * as s from "@/db/schema";
import { auth } from "@/lib/auth";
import { newId } from "@/lib/id";
import { DEFAULT_FINAL_RUBRIC, DEFAULT_SCREENING_RUBRIC } from "@/lib/domain/rubric";
import {
  DEFAULT_4CD_MARKETING_CONTENT,
  DEFAULT_4CD_THEME,
} from "@/lib/domain/tenant";

export const BASE = "https://www.4cdpitch.com";
export const PASSWORD = "correct-horse-battery";

interface TestState {
  requestHeaders: Headers;
  outbox: { to: string; subject: string; text: string; html: string }[];
  /** The delivery key given with each email in the outbox. */
  emailKeys: (string | undefined)[];
  /** "error" is a clear rejection; with "throw" the reply is lost. */
  emailMode: "ok" | "error" | "throw";
  /** Emails wait for this before they are answered. */
  emailGate: Promise<void> | null;
  /** Hosts a test tried to reach for real. Anything left here fails the test. */
  blockedHosts: string[];
  /** Work a route left for after its answer. */
  afterAnswer: (() => Promise<void>)[];
}
export const testState = (
  globalThis as unknown as { __testState: TestState }
).__testState;

// Several people's requests can be under way at once, and a route may ask who is calling
// long after it started. So each request made with `call` or `hold` has its own headers.
const ownRequest = new AsyncLocalStorage<{ headers: Headers }>();
let sharedHeaders = testState.requestHeaders;
Object.defineProperty(testState, "requestHeaders", {
  get: () => ownRequest.getStore()?.headers ?? sharedHeaders,
  set: (headers: Headers) => {
    const store = ownRequest.getStore();
    if (store) store.headers = headers;
    else sharedHeaders = headers;
  },
});

let ipCounter = 0;
/** Each auth call uses a new client IP so the rate limiter stays out of the way. */
function nextIp() {
  ipCounter += 1;
  return `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

/** Does the work that routes left for after their answers. */
export const finishAfterAnswer = () =>
  Promise.all(testState.afterAnswer.splice(0).map((task) => task()));

/** Sends a real HTTP-shaped request through the better-auth handler. */
export async function authRequest(
  path: string,
  opts: {
    body?: unknown;
    cookie?: string;
    origin?: string;
    host?: string;
    headers?: Record<string, string>;
    /** Leaves the work for after the answer undone, to look at the answer alone. */
    answerOnly?: boolean;
  } = {}
): Promise<Response> {
  const headers = new Headers({
    "x-forwarded-for": nextIp(),
    host: opts.host ?? "www.4cdpitch.com",
    ...opts.headers,
  });
  if (opts.cookie) headers.set("cookie", opts.cookie);
  if (opts.body !== undefined) {
    headers.set("content-type", "application/json");
    headers.set("origin", opts.origin ?? BASE);
  }
  const res = await auth.handler(
    new Request(path.startsWith("http") ? path : `${BASE}/api/auth${path}`, {
      method: opts.body !== undefined ? "POST" : "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      redirect: "manual",
    })
  );
  if (!opts.answerOnly) await finishAfterAnswer();
  return res;
}

export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

export async function signUp(email: string, password = PASSWORD, name = "Test Person") {
  const res = await authRequest("/sign-up/email", { body: { email, password, name } });
  if (res.status !== 200) throw new Error(`signup ${res.status}: ${await res.text()}`);
  const { user } = (await res.json()) as { user: { id: string } };
  return { id: user.id, email, cookie: cookieFrom(res) };
}

export async function signIn(email: string, password = PASSWORD) {
  const res = await authRequest("/sign-in/email", { body: { email, password } });
  return { status: res.status, cookie: res.status === 200 ? cookieFrom(res) : "" };
}

/** A signed-in account whose address is already verified. */
export async function verifiedUser(email: string) {
  const u = await signUp(email);
  await db
    .update(s.user)
    .set({ emailVerified: true, phoneNumber: "+19255550123", phoneNumberVerified: true })
    .where(eq(s.user.id, u.id));
  return u;
}

type Proof = (cookie?: string) => Promise<Response>;
/**
 * The ways someone proves they own an address. Each prepares the link, then returns the
 * step that uses it. All of them end every session that was open before.
 */
export const ownerPaths: Record<string, (email: string) => Promise<Proof>> = {
  "verification link": async (email) => {
    const link = lastLink(email);
    return (cookie) => authRequest(link, { cookie });
  },
  "magic link": async (email) => {
    await authRequest("/sign-in/magic-link", { body: { email, callbackURL: "/" } });
    const link = lastLink(email);
    return () => authRequest(link);
  },
  "password reset": async (email) => {
    await authRequest("/request-password-reset", { body: { email, redirectTo: "/reset-password" } });
    const token = new URL(lastLink(email)).pathname.split("/").pop();
    return () => authRequest("/reset-password", { body: { token, newPassword: "the-owner-chose-this" } });
  },
};

export function lastLink(to: string): string {
  const mail = [...testState.outbox].reverse().find((m) => m.to === to);
  const url = mail?.text.match(/https?:\/\/\S+/)?.[0];
  if (!url) throw new Error(`no link emailed to ${to}`);
  return url;
}

export function actAs(user: { cookie: string } | null) {
  testState.requestHeaders = new Headers({ host: "www.4cdpitch.com" });
  if (user) testState.requestHeaders.set("cookie", user.cookie);
}

type Handler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;

export interface CallOptions {
  method?: string;
  body?: unknown;
  search?: string;
  cookie?: string;
  form?: FormData;
  /** Bytes sent as they are, like a file. */
  raw?: Uint8Array<ArrayBuffer>;
}

/** Calls a route handler as the given user and returns status plus parsed JSON. */
export function call<P>(
  handler: Handler<P>,
  user: { cookie: string } | null,
  params: P,
  opts: CallOptions = {}
) {
  return ownRequest.run({ headers: new Headers() }, () => send(handler, user, params, opts));
}

/**
 * Starts a request whose body stops arriving partway, as with a slow or hostile sender.
 * Returns once the route is waiting for the rest; `finish` sends it.
 */
export async function hold<P>(
  handler: Handler<P>,
  user: { cookie: string },
  params: P,
  opts: CallOptions
) {
  const whole = new Response(opts.form ?? JSON.stringify(opts.body));
  const type = opts.form ? whole.headers.get("content-type")! : "application/json";
  const bytes = new Uint8Array(await whole.arrayBuffer());
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let waiting!: () => void;
  const isWaiting = new Promise<void>((r) => (waiting = r));
  let started = false;
  const body = new ReadableStream(
    {
      async pull(stream) {
        if (!started) {
          started = true;
          stream.enqueue(bytes.slice(0, 5));
          return;
        }
        waiting();
        await released;
        stream.enqueue(bytes.slice(5));
        stream.close();
      },
    },
    { highWaterMark: 0 }
  );
  const response = ownRequest.run({ headers: new Headers() }, () => {
    actAs(user);
    const req = new NextRequest(`${BASE}/api/test${opts.search ?? ""}`, {
      method: opts.method ?? "POST",
      headers: { "content-type": type },
      body,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    return handler(req, { params: Promise.resolve(params) });
  });
  const early = await Promise.race([isWaiting, response]);
  if (early) throw new Error(`answered ${early.status} without waiting for the body`);
  return {
    finish: async () => {
      release();
      const res = await response;
      return { status: res.status, json: await res.json() };
    },
  };
}

async function send<P>(
  handler: Handler<P>,
  user: { cookie: string } | null,
  params: P,
  opts: CallOptions
) {
  actAs(user);
  if (opts.cookie) testState.requestHeaders.set("cookie", opts.cookie);
  const hasBody = opts.body !== undefined;
  const req = new NextRequest(`${BASE}/api/test${opts.search ?? ""}`, {
    method: opts.method ?? (hasBody || opts.form ? "POST" : "GET"),
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(opts.body) : (opts.form ?? opts.raw),
  });
  const res = await handler(req, { params: Promise.resolve(params) });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON (e.g. a file)
  }
  return { status: res.status, json, text, res };
}

/** Finds a component in a server-rendered element tree and returns its props. */
export function findProps(
  node: unknown,
  componentName: string
): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findProps(n, componentName);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function" && el.type.name === componentName) return el.props;
  return findProps(el.props?.children, componentName);
}

export async function makeTenant(
  slug: string,
  overrides: Partial<typeof s.tenants.$inferInsert> = {}
) {
  const [row] = await db
    .insert(s.tenants)
    .values({
      id: `tenant_${slug}`,
      slug,
      name: `${slug} Pitch`,
      shortName: slug,
      theme: DEFAULT_4CD_THEME,
      colleges: [{ name: "DVC" }],
      marketingContent: DEFAULT_4CD_MARKETING_CONTENT,
      requirePhoneVerification: false,
      ...overrides,
    })
    .returning();
  return row;
}

export async function makeCycle(
  tenantId: string,
  overrides: Partial<typeof s.cycles.$inferInsert> = {}
) {
  const id = overrides.id ?? newId("cyc");
  const [row] = await db
    .insert(s.cycles)
    .values({
      id,
      tenantId,
      slug: id,
      year: 2027,
      title: "Test cycle",
      isActive: true,
      phase: "open",
      screeningRubric: DEFAULT_SCREENING_RUBRIC,
      finalRubric: DEFAULT_FINAL_RUBRIC,
      ...overrides,
    })
    .returning();
  return row;
}

export async function makeRole(
  cycle: { id: string; tenantId: string },
  email: string,
  role: "admin" | "judge" | "screener",
  overrides: Partial<typeof s.cycleRoles.$inferInsert> = {}
) {
  // An admin invite needs a sender to work. Pass `invitedBy: null` for one without.
  let invitedBy: string | null = null;
  if (role === "admin" && !overrides.userId && overrides.invitedBy === undefined) {
    invitedBy = "user_sender";
    await db.insert(s.user)
      .values({ id: invitedBy, name: "Sender", email: "sender@platform.example" })
      .onConflictDoNothing();
  }
  const [row] = await db
    .insert(s.cycleRoles)
    .values({
      id: newId("cr"),
      tenantId: cycle.tenantId,
      cycleId: cycle.id,
      invitedEmail: email,
      role,
      inviteToken: newId("inv"),
      invitedBy,
      ...overrides,
    })
    .returning();
  return row;
}

export async function makeApp(
  cycle: { id: string; tenantId: string },
  leadUserId: string,
  overrides: Partial<typeof s.applications.$inferInsert> = {}
) {
  const [row] = await db
    .insert(s.applications)
    .values({
      id: newId("app"),
      tenantId: cycle.tenantId,
      cycleId: cycle.id,
      leadUserId,
      // A real entry has a submission time from its first submission on.
      submittedAt: (overrides.status ?? "draft") === "draft" ? null : new Date(),
      businessName: "Delta Grounds",
      summary: "Coffee cart",
      ideaDescription: "A cart that sells coffee.",
      college: "DVC",
      courseEnrolledConfirmed: true,
      ipAgreementConfirmed: true,
      ...overrides,
    })
    .returning();
  await db.insert(s.applicationMembers).values({
    id: newId("mem"),
    applicationId: row.id,
    fullName: "Founder Person",
    email: "founder@example.com",
    isLead: true,
  });
  return row;
}

export { db, s, eq };

/** All text and prop values in a server-rendered tree, i.e. what the browser is sent. */
export function renderedText(node: unknown, seen = new Set<unknown>()): string {
  if (typeof node === "string" || typeof node === "number") return `${node}\n`;
  if (!node || typeof node !== "object" || seen.has(node)) return "";
  seen.add(node);
  if (Array.isArray(node)) return node.map((x) => renderedText(x, seen)).join("");
  const source = "props" in node ? (node as { props: object }).props : node;
  return Object.values(source ?? {}).map((v) => renderedText(v, seen)).join("");
}
