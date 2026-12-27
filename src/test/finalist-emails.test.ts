import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { GET as leaderboard } from "@/app/api/tenants/[tenant]/admin/screening/leaderboard/route";
import { GET as myApps } from "@/app/api/tenants/[tenant]/applications/route";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, testState, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type App = typeof s.applications.$inferSelect;
let n = 0;
let slug: string;
let admin: User;
let second: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let app: App;

beforeEach(async () => {
  slug = `mail${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "mentoring" });
  [admin, second] = [await verifiedUser(`one${n}@school.edu`), await verifiedUser(`two${n}@school.edu`)];
  for (const u of [admin, second]) await makeRole(cycle, u.email, "admin", { userId: u.id });
  lead = await verifiedUser(`lead${n}@student.edu`);
  app = await makeApp(cycle, lead.id, { status: "under_review" });
  testState.outbox.length = 0;
  testState.emailKeys.length = 0;
});

const act = (body: object, by = admin) =>
  call(finalists, by, { tenant: slug }, { body: { applicationId: app.id, ...body } });
const promote = (by = admin) => act({ action: "set_status", status: "finalist", notify: true }, by);
const resend = (by = admin, more = {}) => act({ action: "resend_email", ...more }, by);
const board = async () =>
  (await call(leaderboard, admin, { tenant: slug })).json.leaderboard.find(
    (r: { id: string }) => r.id === app.id
  );
const saved = async () => (await db.select().from(s.applications).where(eq(s.applications.id, app.id)))[0];
const setMail = async (change: object) =>
  db.update(s.applications).set({ decisionEmail: { ...(await saved()).decisionEmail!, ...change } })
    .where(eq(s.applications.id, app.id));

const sends: Record<string, () => Promise<Awaited<ReturnType<typeof act>>>> = {
  finalist: () => promote(),
  alternate: () => act({ action: "set_status", status: "alternate", alternateOrder: 1, notify: true }),
  "not selected": () => act({ action: "set_status", status: "not_selected", notify: true }),
  "promoted alternate": () => act({ action: "promote_alternate", alternateApplicationId: app.id }),
};

describe.each(Object.entries(sends))("a failed %s email", (_name, send) => {
  it("is shown as failed and can be sent again without changing the status", async () => {
    testState.emailMode = "error";
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, emailed: false, email: "failed" });
    const { status, updatedAt } = await saved();
    expect((await board()).emailState).toBe("failed");

    testState.emailMode = "ok";
    const again = await resend();
    expect(again.json).toMatchObject({ emailed: true, email: "sent" });
    expect(testState.outbox).toHaveLength(2);
    expect(testState.outbox[1]).toEqual(testState.outbox[0]);
    expect(await saved()).toMatchObject({ status, updatedAt });
    expect((await board()).emailState).toBe("sent");
  });
});

describe("a successful email", () => {
  it("is shown as sent and is not sent again by a resend", async () => {
    expect((await promote()).json).toMatchObject({ emailed: true, email: "sent" });
    expect((await board()).emailState).toBe("sent");
    expect((await resend()).status).toBe(409);
    expect((await resend(admin, { evenIfUnknown: true })).status).toBe(409);
    expect(testState.outbox).toHaveLength(1);
  });

  it("control: is sent once by a double click or two organizers on Promote", async () => {
    await Promise.all([promote(), promote(), promote(second)]);
    expect(testState.outbox).toHaveLength(1);
  });
});

describe("Send Email Again", () => {
  it.each([["a double click", () => admin], ["two organizers", () => second]])(
    "sends once for %s",
    async (_name, other) => {
      testState.emailMode = "error";
      await promote();
      testState.emailMode = "ok";
      // Keep the first resend waiting at the provider while the other arrives.
      let release!: () => void;
      testState.emailGate = new Promise((r) => (release = r));
      const first = resend();
      await vi.waitFor(() => expect(testState.outbox).toHaveLength(2));
      expect((await board()).emailState).toBe("sending");
      const late = await resend(other());
      expect(late.status).toBe(409);
      release();
      expect((await first).json.emailed).toBe(true);
      expect((await resend(other())).status).toBe(409);
      expect(testState.outbox).toHaveLength(2);
    }
  );

  it("sends once when many arrive together", async () => {
    testState.emailMode = "error";
    await promote();
    testState.emailMode = "ok";
    const all = await Promise.all([admin, second, admin, second, admin].map((u) => resend(u)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(testState.outbox).toHaveLength(2);
  });

  it("can fail and be tried again", async () => {
    testState.emailMode = "error";
    await promote();
    expect((await resend()).json).toMatchObject({ ok: true, emailed: false, email: "failed" });
    testState.emailMode = "ok";
    expect((await resend()).json.emailed).toBe(true);
  });

  it("is refused when the status has changed since, or no email was sent", async () => {
    expect((await resend()).status).toBe(409);
    testState.emailMode = "error";
    await promote();
    testState.emailMode = "ok";
    await act({ action: "set_status", status: "not_selected", notify: false });
    expect((await board()).emailState).toBeNull();
    expect((await resend()).status).toBe(409);
    expect(testState.outbox).toHaveLength(1);
  });

  it("sends the current alternate number, as a new message", async () => {
    testState.emailMode = "throw";
    await act({ action: "set_status", status: "alternate", alternateOrder: 1, notify: true });
    await act({ action: "set_status", status: "alternate", alternateOrder: 2, notify: false });
    testState.emailMode = "ok";
    await resend(admin, { evenIfUnknown: true });
    expect(testState.outbox[1].subject).toContain("Alternate #2");
    expect(testState.emailKeys[1]).not.toBe(testState.emailKeys[0]);
  });
});

describe("an email whose result is not known", () => {
  it("keeps the status change, and needs confirmation to send again with the same key", async () => {
    testState.emailMode = "throw";
    expect((await promote()).json).toMatchObject({ ok: true, emailed: false, email: "unknown" });
    expect((await board()).emailState).toBe("unknown");
    testState.emailMode = "ok";
    expect((await resend()).json.code).toBe("EMAIL_UNCONFIRMED");
    expect(testState.outbox).toHaveLength(1);
    expect((await resend(admin, { evenIfUnknown: true })).json.emailed).toBe(true);
    expect(testState.emailKeys[0]).toBeTruthy();
    expect(testState.emailKeys[1]).toBe(testState.emailKeys[0]);
  });

  it("uses a new key after a clear rejection", async () => {
    testState.emailMode = "error";
    await promote();
    await resend();
    expect(testState.emailKeys[1]).not.toBe(testState.emailKeys[0]);
  });

  it("includes one interrupted while sending", async () => {
    await promote();
    await setMail({ status: "sending", at: new Date().toISOString() });
    expect((await board()).emailState).toBe("sending");
    expect((await resend(admin, { evenIfUnknown: true })).status).toBe(409);
    await setMail({ at: new Date(Date.now() - 16 * 60_000).toISOString() });
    expect((await board()).emailState).toBe("unknown");
  });

  it("control: does not include one that went out while the message log was down", async () => {
    await db.$client.query("ALTER TABLE communication_logs RENAME TO logs_away");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await promote();
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ emailed: true, email: "sent" });
      expect((await saved()).status).toBe("finalist");
    } finally {
      quiet.mockRestore();
      await db.$client.query("ALTER TABLE logs_away RENAME TO communication_logs");
    }
  });
});

it("applicants do not see the email record, and older entries show nothing", async () => {
  expect((await board()).emailState).toBeNull();
  testState.emailMode = "error";
  await promote();
  const mine = await call(myApps, lead, { tenant: slug });
  expect(mine.json.applications[0].id).toBe(app.id);
  expect(mine.text).not.toContain("decisionEmail");
});
