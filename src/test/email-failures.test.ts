import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { GET as messages } from "@/app/api/tenants/[tenant]/admin/messages/route";
import { POST as inviteToRoster } from "@/app/api/tenants/[tenant]/admin/roster/route";
import { PATCH as patchApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { maxDuration } from "@/app/api/auth/[...all]/route";
import { EMAIL_TIMEOUT_MS } from "@/lib/comms";
import {
  authRequest, call, cookieFrom, db, eq, finishAfterAnswer, makeApp, makeCycle, makeRole, makeTenant, PASSWORD, s,
  signIn, signUp, testState, verifiedUser,
} from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let admin: User;
let printed: string[];

beforeEach(async () => {
  slug = `nomail${++n}`;
  cycle = await makeCycle((await makeTenant(slug)).id);
  admin = await verifiedUser(`boss@${slug}.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  await db.delete(s.communicationLogs);
  testState.outbox.length = 0;
  printed = [];
  for (const level of ["log", "error", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void printed.push(args.join(" ")));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** The two ways an email certainly does not go out. */
const failures: Record<string, () => void> = {
  "the settings are missing on a deployed site": () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "");
  },
  "the service refuses the email": () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    testState.emailMode = "error";
  },
};
const loseReply = () => {
  testState.emailMode = "throw";
};

/** Nothing a person sees names the service, its settings or its answer. */
const expectPlain = (text: string) =>
  expect(text).not.toMatch(/resend_|api.?key|rejected|network down|provider|not set/i);

/** What was stored about an email that did not go out. */
async function expectLoggedAsFailed(to: string) {
  const rows = await db.select().from(s.communicationLogs)
    .where(eq(s.communicationLogs.recipient, to));
  expect(rows.map((r) => r.status)).toEqual(["failed"]);
  expect(rows[0].errorMessage).toBeTruthy();
  // The service's own words can repeat the email, so none of them are kept.
  expect(rows[0].errorMessage).not.toMatch(/rejected|network down|http|hello|hi /i);
  expect(JSON.stringify(rows)).not.toMatch(/\/invite\/|\/api\/auth\/|token=/);
  expect(printed.join("\n")).not.toMatch(/\/invite\/|\/api\/auth\/|token=|DEV EMAIL/);
}

const signUpBody = (email: string) => ({ email, password: PASSWORD, name: "New Person" });
const resetFor = (email: string) =>
  authRequest("/request-password-reset", { body: { email, redirectTo: "/reset-password" } });
const magicFor = (email: string) =>
  authRequest("/sign-in/magic-link", { body: { email, callbackURL: "/" } });
const verifyFor = (email: string, cookie?: string) =>
  authRequest("/send-verification-email", { body: { email, callbackURL: "/" }, cookie });
/** Everything in an answer that the sender can see. */
const seen = async (res: Response) => ({
  status: res.status,
  body: await res.text(),
  headers: [...res.headers].filter(([k]) => !/rate|date/i.test(k)),
});

describe.each(Object.entries(failures))("when %s", (_name, fail) => {
  it("sign-up still makes the account and signs in, and says the email is missing", async () => {
    fail();
    const email = `new@${slug}.edu`;
    const res = await authRequest("/sign-up/email", { body: signUpBody(email) });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-verification-email")).toBe("failed");
    expect(cookieFrom(res)).toContain("session_token");
    expect((await signIn(email)).status).toBe(200);
    expect(await db.select().from(s.user).where(eq(s.user.email, email))).toHaveLength(1);
    await expectLoggedAsFailed(email);
  });

  it("asking for the verification email again says it was not sent, and can be repeated", async () => {
    const person = await signUp(`unverified@${slug}.edu`);
    testState.outbox.length = 0;
    fail();
    for (let i = 0; i < 2; i++) {
      const res = await verifyFor(person.email, person.cookie);
      expect(res.status).toBeGreaterThanOrEqual(500);
      const { message } = (await res.json()) as { message: string };
      expect(message).toMatch(/not sent|couldn't send|can't send/);
      expect(message).toMatch(/try again/);
      expectPlain(message);
    }
    vi.unstubAllEnvs();
    testState.emailMode = "ok";
    expect((await verifyFor(person.email, person.cookie)).status).toBe(200);
  });

  it("a sign-in link says it was not sent, the same way for every address", async () => {
    fail();
    const known = await seen(await magicFor(admin.email));
    const unknown = await seen(await magicFor(`nobody@${slug}.edu`));
    expect(known.status).toBeGreaterThanOrEqual(500);
    expect(known).toEqual(unknown);
    const { message } = JSON.parse(known.body);
    expect(message).toMatch(/try again/);
    expectPlain(message);
  });

  it.each(["screener", "judge", "admin"] as const)("a %s invite is kept and reported as not sent", async (role) => {
    fail();
    const email = `invitee@${slug}.edu`;
    const res = await call(inviteToRoster, admin, { tenant: slug }, { body: { email, role } });
    expect(res.status).toBe(201);
    expect(res.json.email).toBe("failed");
    expect(res.json.member).toMatchObject({ invitedEmail: email, isActive: true });
    expectPlain(JSON.stringify(res.json));
    expect(await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, email)))
      .toHaveLength(1);
    await expectLoggedAsFailed(email);
    const log = await call(messages, admin, { tenant: slug });
    expect(log.json.logs.map((l: { status: string }) => l.status)).toEqual(["failed"]);
  });

  it("an application is submitted once, and the answer says the receipt is missing", async () => {
    const lead = await verifiedUser(`lead@${slug}.edu`);
    const app = await makeApp(cycle, lead.id, {
      initialDeckUrl: "/api/files/x.pdf", initialDeckFilename: "x.pdf", initialDeckSlideCount: 3,
    });
    await db.delete(s.communicationLogs);
    fail();
    const submit = () => call(patchApp, lead, { tenant: slug, id: app.id }, {
      method: "PATCH", body: { submit: true },
    });
    const res = await submit();
    expect(res.status, res.text).toBe(200);
    expect(res.json.application.status).toBe("submitted");
    expect(res.json.receipt).toBe("failed");
    expectPlain(JSON.stringify(res.json));
    await expectLoggedAsFailed(lead.email);
    // Saving again is an edit, not a second submission, so it sends nothing.
    const again = await submit();
    expect(again.status).toBe(200);
    expect(again.json.receipt).toBeUndefined();
    expect(await db.select().from(s.communicationLogs)).toHaveLength(1);
  });

  it.each(["finalist", "alternate", "not_selected"])("a team's %s status is kept and its email shown as failed", async (status) => {
    const lead = await verifiedUser(`team@${slug}.edu`);
    const app = await makeApp(cycle, lead.id, { status: "under_review" });
    await db.delete(s.communicationLogs);
    fail();
    const res = await call(finalists, admin, { tenant: slug }, {
      body: { action: "set_status", applicationId: app.id, status },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, email: "failed", emailed: false });
    const [saved] = await db.select().from(s.applications).where(eq(s.applications.id, app.id));
    expect(saved.status).toBe(status);
    await expectLoggedAsFailed(lead.email);
  });
});

describe("a deployed site without the email settings", () => {
  // Decided before any account is looked up, so the answer cannot depend on one.
  it.each([
    ["password reset", resetFor],
    ["sign-in link", magicFor],
    ["verification email", (email: string) => verifyFor(email)],
  ])("%s: says so to everyone in the same words, without looking the address up", async (_n, ask) => {
    await signUp(`plain@${slug}.edu`);
    failures["the settings are missing on a deployed site"]();
    const query = vi.spyOn(db, "select");
    const answers = await Promise.all(
      [admin.email, `plain@${slug}.edu`, `nobody@${slug}.edu`].map(async (e) => seen(await ask(e)))
    );
    expect(answers[0].status).toBe(503);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(query).not.toHaveBeenCalled();
    const { message } = JSON.parse(answers[0].body);
    expect(message).toMatch(/not sent|can't send/);
    expectPlain(message);
    expect(await db.select().from(s.verification)
      .where(eq(s.verification.value, admin.id))).toEqual([]);
  });
});

describe("a password reset, or a verification email asked for by a stranger", () => {
  const asks: Record<string, (email: string, more?: object) => Promise<Response>> = {
    "password reset": (email, more) =>
      authRequest("/request-password-reset", { body: { email, redirectTo: "/reset-password" }, ...more }),
    "verification email": (email, more) =>
      authRequest("/send-verification-email", { body: { email, callbackURL: "/" }, ...more }),
  };
  const services: Record<string, () => void> = {
    "works": () => {},
    "refuses": failures["the service refuses the email"],
    "fails": loseReply,
    "is slow": () => {
      testState.emailGate = new Promise(() => {});
    },
  };
  const each = Object.keys(asks).flatMap((ask) => Object.keys(services).map((how) => [ask, how]));

  it.each(each)("%s: the answer is the same for every address when the service %s", async (ask, how) => {
    await signUp(`plain@${slug}.edu`);
    testState.outbox.length = 0;
    services[how]();
    const answers = [];
    for (const e of [admin.email, `plain@${slug}.edu`, `nobody@${slug}.edu`]) {
      answers.push(await seen(await asks[ask](e, { answerOnly: true })));
    }
    expect(answers[0].status).toBe(200);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // The service has not even been asked yet, so it can't have slowed the answer down.
    expect(testState.outbox).toEqual([]);
    expect(testState.afterAnswer.length).toBeGreaterThan(0);
  });

  it.each(Object.keys(asks))("%s: a failure after the answer is recorded without the link", async (ask) => {
    const email = `plain@${slug}.edu`;
    await signUp(email);
    for (const fail of [failures["the service refuses the email"], loseReply]) {
      await db.delete(s.communicationLogs);
      fail();
      await asks[ask](email);
      await expectLoggedAsFailed(email);
      expect(printed.join("\n")).toMatch(/\[email\] (Resend refused|No answer)/);
      printed.length = 0;
    }
  });

  it.each(Object.keys(asks))("%s: works on the next try, and the limit is the same for every address", async (ask) => {
    const known = `plain@${slug}.edu`;
    await signUp(known);
    const results = [];
    for (const [i, email] of [known, `nobody@${slug}.edu`].entries()) {
      const headers = { "x-forwarded-for": `10.9.${n % 250}.${i + 1}` };
      testState.outbox.length = 0;
      testState.emailMode = "error";
      const answers = [await seen(await asks[ask](email, { headers }))];
      testState.emailMode = "ok";
      for (let j = 0; j < 3; j++) answers.push(await seen(await asks[ask](email, { headers })));
      if (email === known) expect(testState.outbox).toHaveLength(3);
      results.push(answers);
    }
    expect(results[0].map((r) => r.status)).toEqual([200, 200, 200, 429]);
    expect(results[1]).toEqual(results[0]);
  });
});

describe("an email service that does not answer", () => {
  it("is given up on in time to record it, within the auth route's limit", async () => {
    expect(EMAIL_TIMEOUT_MS / 1000).toBeLessThanOrEqual(maxDuration - 15);
    testState.emailGate = new Promise(() => {});
    await authRequest("/request-password-reset", { body: { email: admin.email }, answerOnly: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const done = finishAfterAnswer();
      await vi.advanceTimersByTimeAsync(EMAIL_TIMEOUT_MS);
      vi.useRealTimers();
      await done;
    } finally {
      vi.useRealTimers();
    }
    await expectLoggedAsFailed(admin.email);
  });
});

describe("a lost reply", () => {
  it("does not claim that the email failed", async () => {
    loseReply();
    const email = `new@${slug}.edu`;
    const res = await authRequest("/sign-up/email", { body: signUpBody(email) });
    expect(res.headers.get("x-verification-email")).toBe("unknown");
    const link = await magicFor(email);
    expect(link.status).toBe(502);
    expect(((await link.json()) as { message: string }).message).toMatch(/check your inbox/i);
  });
});

describe("a message log that cannot be written", () => {
  it("does not fail an action whose email went out", async () => {
    const insert = db.insert.bind(db);
    vi.spyOn(db, "insert").mockImplementation(((table: never) => {
      if (table === s.communicationLogs) throw new Error("log is down: /invite/SECRET");
      return insert(table);
    }) as never);
    const res = await call(inviteToRoster, admin, { tenant: slug }, {
      body: { email: `invitee@${slug}.edu`, role: "judge" },
    });
    expect(res.status).toBe(201);
    expect(res.json.email).toBe("sent");
    expect(testState.outbox).toHaveLength(1);
    expect(printed.join("\n")).not.toContain("SECRET");
  });
});

describe("control: with the email service working", () => {
  it("sign-up has nothing to report", async () => {
    const res = await authRequest("/sign-up/email", { body: signUpBody(`fine@${slug}.edu`) });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-verification-email")).toBeNull();
  });
});

describe("control: on a developer's machine without the settings", () => {
  it("the email is printed and counts as sent", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await magicFor(admin.email)).status).toBe(200);
    expect(printed.join("\n")).toMatch(/\[DEV EMAIL\][\s\S]*magic-link\/verify\?token=/);
    const [row] = await db.select().from(s.communicationLogs);
    expect(row).toMatchObject({ status: "logged", provider: "console", errorMessage: null });
  });
});
