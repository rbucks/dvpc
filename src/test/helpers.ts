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
  emailMode: "ok" | "error" | "throw";
  /** Hosts a test tried to reach for real. Anything left here fails the test. */
  blockedHosts: string[];
}
export const testState = (
  globalThis as unknown as { __testState: TestState }
).__testState;

let ipCounter = 0;
/** Each auth call uses a new client IP so the rate limiter stays out of the way. */
function nextIp() {
  ipCounter += 1;
  return `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

/** Sends a real HTTP-shaped request through the better-auth handler. */
export function authRequest(
  path: string,
  opts: {
    body?: unknown;
    cookie?: string;
    origin?: string;
    host?: string;
    headers?: Record<string, string>;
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
  return auth.handler(
    new Request(path.startsWith("http") ? path : `${BASE}/api/auth${path}`, {
      method: opts.body !== undefined ? "POST" : "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      redirect: "manual",
    })
  );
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

/** Calls a route handler as the given user and returns status plus parsed JSON. */
export async function call<P>(
  handler: Handler<P>,
  user: { cookie: string } | null,
  params: P,
  opts: { method?: string; body?: unknown; search?: string; cookie?: string; form?: FormData } = {}
) {
  actAs(user);
  if (opts.cookie) testState.requestHeaders.set("cookie", opts.cookie);
  const hasBody = opts.body !== undefined;
  const req = new NextRequest(`${BASE}/api/test${opts.search ?? ""}`, {
    method: opts.method ?? (hasBody || opts.form ? "POST" : "GET"),
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(opts.body) : opts.form,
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
  const [row] = await db
    .insert(s.cycleRoles)
    .values({
      id: newId("cr"),
      tenantId: cycle.tenantId,
      cycleId: cycle.id,
      invitedEmail: email,
      role,
      inviteToken: newId("inv"),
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
