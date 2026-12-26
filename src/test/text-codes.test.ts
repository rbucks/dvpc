import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as sendOtp } from "@/app/api/phone/send-otp/route";
import { POST as verifyOtp } from "@/app/api/phone/verify-otp/route";
import { GET as messages } from "@/app/api/tenants/[tenant]/admin/messages/route";
import { call, db, eq, makeCycle, makeRole, makeTenant, s, signUp, verifiedUser } from "./helpers";

// Codes are turned off in the app. This keeps their code tested.
vi.mock("@/lib/phone-codes", () => ({ PHONE_CODES_ON: true }));

const PHONE = "+19255550177";
const none = {} as Record<string, never>;
type User = Awaited<ReturnType<typeof signUp>>;
type Twilio = (text: string) => Response | Promise<Response>;

const blocked = globalThis.fetch;
let n = 0;
let u: User;
let admin: User;
let slug: string;
/** Every text Twilio was asked to send. */
let texts: string[];
let printed: string[];

const send = () => call(sendOtp as never, u, none, { body: { phoneNumber: PHONE, tenantSlug: slug } });
const verify = (code: string) =>
  call(verifyOtp as never, u, none, { body: { phoneNumber: PHONE, code } });
const codeIn = (text: string) => text.match(/\b\d{6}\b/)![0];
const lastCode = () => codeIn(texts.at(-1)!);
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

/** Moves this account's codes a minute back, as if the wait had passed. */
const waitAMinute = () =>
  db.$client.query(
    `UPDATE phone_verifications SET created_at = created_at - interval '61 seconds' WHERE user_id = $1`,
    [u.id]
  );

function deployed() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
}
function twilio(answer: Twilio) {
  vi.stubEnv("TWILIO_ACCOUNT_SID", "ACmadeup");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "made-up");
  vi.stubEnv("TWILIO_FROM_NUMBER", "+15005550006");
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const text = new URLSearchParams(String(init.body)).get("Body")!;
    texts.push(text);
    return answer(text);
  }) as typeof fetch;
}
const accepts: Twilio = () => Response.json({ sid: "SM1" }, { status: 201 });
const refuses: Twilio = (text) =>
  Response.json({ code: 21211, message: `Invalid 'To' for: ${text}` }, { status: 400 });
const breaks: Twilio = (text) => new Response(`upstream failed: ${text}`, { status: 503 });
const throws: Twilio = (text) => {
  throw new Error(`timed out sending: ${text}`);
};

async function logRow() {
  const rows = await db.select().from(s.communicationLogs)
    .where(eq(s.communicationLogs.tenantId, `tenant_${slug}`));
  expect(rows).toHaveLength(1);
  const seen = await call(messages, admin, { tenant: slug });
  expect(seen.json.logs).toHaveLength(1);
  for (const { subject, body, errorMessage } of [rows[0], seen.json.logs[0]]) {
    expect(`${subject} ${body} ${errorMessage}`).not.toMatch(/\d{6}/);
  }
  return rows[0];
}

/** The answer after a failed text: plain, and without the code or the provider. */
function expectPlainFailure(res: Awaited<ReturnType<typeof send>>, mayHaveArrived: boolean) {
  expect(res.status).toBe(502);
  expect(res.json).toEqual({
    error: expect.stringMatching(/could not .*contact the organizers/),
    phoneNumber: PHONE,
    mayHaveArrived,
    retryAfterSeconds: expect.any(Number),
  });
  expect(res.json.error).not.toMatch(/twilio|\d/i);
  expect(res.json.retryAfterSeconds).toBeGreaterThan(50);
  expect(res.json.retryAfterSeconds).toBeLessThanOrEqual(60);
  expect(printed.join("\n")).not.toMatch(/\b\d{6}\b/);
}

async function expectOneMinuteWait() {
  const asked = texts.length;
  const again = await send();
  expect(again.status).toBe(429);
  expect(again.json.retryAfterSeconds).toBeLessThanOrEqual(60);
  expect(texts).toHaveLength(asked);
  await waitAMinute();
  expect((await send()).status).not.toBe(429);
}

beforeEach(async () => {
  slug = `texts-${++n}`;
  const tenant = await makeTenant(slug);
  const cycle = await makeCycle(tenant.id);
  admin = await verifiedUser(`texts-admin${n}@school.edu`);
  await makeRole(cycle, admin.email, "admin");
  u = await signUp(`texts${n}@school.edu`);
  texts = [];
  printed = [];
  for (const m of ["log", "error", "warn", "info"] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => void printed.push(a.join(" ")));
  }
});

afterEach(() => {
  globalThis.fetch = blocked;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a text with a code", () => {
  it("is not reported as sent by a deployment without Twilio", async () => {
    deployed();
    expectPlainFailure(await send(), false);
    expect(await logRow()).toMatchObject({
      status: "failed", errorMessage: "Not sent: the TWILIO_ settings are missing.",
    });
    expect((await verify("123456")).json.error).toMatch(/No active verification code/);
    await expectOneMinuteWait();
  });

  it("that Twilio refuses leaves only Twilio's error number", async () => {
    deployed();
    twilio(refuses);
    expectPlainFailure(await send(), false);
    expect(await logRow()).toMatchObject({
      status: "failed", errorMessage: "Twilio answered 400 with error 21211.",
    });
    expect((await verify(lastCode())).json.error).toMatch(/No active verification code/);
    await expectOneMinuteWait();
  });

  it("is not kept when Twilio's error number holds the code", async () => {
    deployed();
    twilio((text) => Response.json({ code: Number(`9${codeIn(text).slice(1)}`) }, { status: 400 }));
    expectPlainFailure(await send(), false);
    expect((await logRow()).errorMessage).toBe("Twilio answered 400.");
  });

  it.each([["gets no answer", throws], ["meets a fault at Twilio", breaks]])(
    "that %s may have arrived, so its code works",
    async (_name, answer) => {
      deployed();
      twilio(answer);
      expectPlainFailure(await send(), true);
      expect(await logRow()).toMatchObject({ status: "failed" });
      const code = lastCode();
      expect((await send()).status).toBe(429);
      expect(texts).toHaveLength(1);
      expect((await verify(code)).status).toBe(200);
    }
  );

  it("that is sent works once, and the next one has to wait", async () => {
    deployed();
    twilio(accepts);
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, phoneNumber: PHONE });
    expect(res.text).not.toContain(lastCode());
    expect(await logRow()).toMatchObject({ status: "sent", provider: "twilio", errorMessage: null });
    const code = lastCode();
    expect((await send()).status).toBe(429);
    expect((await verify(code)).status).toBe(200);
    expect((await verify(code)).status).toBe(400);
  });

  it("is shown on a developer's machine but not kept in the log", async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.json.devCode).toMatch(/^\d{6}$/);
    expect(printed.join("\n")).toContain(res.json.devCode);
    expect(await logRow()).toMatchObject({ status: "logged", provider: "console" });
    expect((await send()).status).toBe(429);
    expect((await verify(res.json.devCode)).status).toBe(200);
  });
});

describe("after a failed text", () => {
  it("an earlier code still works, with only the tries it had left", async () => {
    deployed();
    twilio(accepts);
    await send();
    const first = lastCode();
    for (let i = 0; i < 3; i++) await verify(wrong(first));
    await waitAMinute();
    twilio(refuses);
    expect((await send()).status).toBe(502);
    expect((await verify(wrong(first))).json.error).toContain("1 attempt remaining");
    expect((await verify(first)).status).toBe(200);
  });

  it("an earlier code with no tries left stays used up", async () => {
    deployed();
    twilio(accepts);
    await send();
    const first = lastCode();
    for (let i = 0; i < 5; i++) await verify(wrong(first));
    await waitAMinute();
    twilio(refuses);
    await send();
    expect((await verify(first)).status).toBe(429);
  });

  it("that may have arrived, only the newest code works", async () => {
    deployed();
    twilio(accepts);
    await send();
    const first = lastCode();
    await waitAMinute();
    twilio(throws);
    await send();
    const second = lastCode();
    if (first !== second) expect((await verify(first)).status).toBe(400);
    expect((await verify(second)).status).toBe(200);
  });
});

it.each([["accepts", accepts], ["refuses", refuses]])(
  "asks Twilio for one text when several requests come at once and it %s",
  async (_name, answer) => {
    deployed();
    twilio(answer);
    // Holds the account until every request is waiting for it.
    const holder = await db.$client.connect();
    let requests: ReturnType<typeof send>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE`, [u.id]);
      requests = Array.from({ length: 3 }, send);
      await vi.waitFor(async () => {
        const { rows } = await db.$client.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
        );
        expect(rows[0].n).toBe(3);
      }, 5000);
    } finally {
      await holder.query("COMMIT");
      holder.release();
    }
    const all = await Promise.all(requests);
    expect(all.filter((r) => r.status === 429)).toHaveLength(2);
    expect(texts).toHaveLength(1);
  }
);
