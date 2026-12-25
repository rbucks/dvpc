import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { PATCH as saveApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import {
  call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, testState, verifiedUser,
} from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type Status = typeof s.applications.$inferSelect.status;
let n = 0;
let slug: string;
let admin: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeEach(async () => {
  slug = `withdrawn${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "mentoring" });
  admin = await verifiedUser(`organizer${n}@school.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id, acceptedAt: new Date() });
  lead = await verifiedUser(`lead${n}@student.edu`);
  testState.outbox.length = 0;
});
afterEach(() => vi.restoreAllMocks());

const app = (status: Status, more: Partial<typeof s.applications.$inferInsert> = {}) =>
  makeApp(cycle, lead.id, { status, ...more });
const act = (body: unknown) => call(finalists, admin, { tenant: slug }, { body });
const setStatus = (id: string, status: Status, more = {}) =>
  act({ action: "set_status", applicationId: id, status, notify: true, ...more });
const promote = (more = {}) => act({ action: "promote_alternate", ...more });
const withdraw = (id: string) =>
  call(saveApp, lead, { tenant: slug, id }, { method: "PATCH", body: { action: "withdraw" } });
const statusOf = async (id: string) =>
  (await db.select().from(s.applications).where(eq(s.applications.id, id)))[0].status;
const mail = () => testState.outbox.map((m) => m.subject);

/** The ways an organizer can make a team a finalist or alternate. */
const ways: Record<string, (id: string) => ReturnType<typeof act>> = {
  "Promote Finalist": (id) => setStatus(id, "finalist"),
  Alt: (id) => setStatus(id, "alternate", { alternateOrder: 1 }),
  "Promote Alternate": (id) => promote({ alternateApplicationId: id }),
};

/** Queues both requests on the entry's lock in the given order, then lets them run. */
async function inOrder<A, B>(id: string, first: () => Promise<A>, second: () => Promise<B>) {
  const holder = new Client(process.env.DATABASE_URL);
  const watch = new Client(process.env.DATABASE_URL);
  await holder.connect();
  await watch.connect();
  const waiting = async (count: number) => {
    for (let i = 0; i < 300; i++) {
      const { rowCount } = await watch.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      );
      if ((rowCount ?? 0) >= count) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`never saw ${count} requests waiting`);
  };
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM applications WHERE id = $1 FOR UPDATE", [id]);
    const a = first();
    await waiting(1);
    const b = second();
    await waiting(2);
    await holder.query("COMMIT");
    return await Promise.all([a, b]);
  } finally {
    await holder.end();
    await watch.end();
  }
}

describe.each(Object.entries(ways))("%s", (_name, run) => {
  it("refuses a team that withdrew after the organizer's screen loaded", async () => {
    const a = await app("alternate", { alternateOrder: 1 });
    expect((await withdraw(a.id)).status).toBe(200);
    const res = await run(a.id);
    expect(await statusOf(a.id)).toBe("withdrawn");
    expect(mail()).toEqual([]);
    expect(res.status).toBe(409);
    expect(res.json.error).toMatch(/Delta Grounds.*withdrawn/);
  });

  it("refuses when the withdrawal gets there first", async () => {
    const a = await app("alternate", { alternateOrder: 2 });
    const [w, p] = await inOrder(a.id, () => withdraw(a.id), () => run(a.id));
    expect(await statusOf(a.id)).toBe("withdrawn");
    expect(mail()).toEqual([]);
    expect([w.status, p.status]).toEqual([200, 409]);
  });

  it("leaves the team withdrawn when the promotion gets there first", async () => {
    const a = await app("alternate", { alternateOrder: 2 });
    const [p, w] = await inOrder(a.id, () => run(a.id), () => withdraw(a.id));
    expect([p.status, w.status]).toEqual([200, 200]);
    expect(await statusOf(a.id)).toBe("withdrawn");
  });

  it("does not email a team that withdraws between the save and the email", async () => {
    const a = await app("alternate", { alternateOrder: 2 });
    const real = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
      const result = await real(fn);
      await db.update(s.applications).set({ status: "withdrawn" }).where(eq(s.applications.id, a.id));
      return result;
    }) as never);
    expect((await run(a.id)).status).toBe(200);
    expect(mail()).toEqual([]);
  });
});

describe("a withdrawn team", () => {
  it.each(["not_selected", "under_review"] as const)(
    "cannot be moved to %s and then made a finalist",
    async (step) => {
      const a = await app("withdrawn");
      expect((await setStatus(a.id, step)).status).toBe(409);
      expect((await setStatus(a.id, "finalist")).status).toBe(409);
      expect(await statusOf(a.id)).toBe("withdrawn");
      expect(mail()).toEqual([]);
    }
  );
});

describe("promoting the next alternate", () => {
  it("skips one that withdraws at that moment and takes the one after", async () => {
    const one = await app("alternate", { alternateOrder: 1, businessName: "One" });
    const two = await app("alternate", { alternateOrder: 2, businessName: "Two" });
    const [w, p] = await inOrder(one.id, () => withdraw(one.id), () => promote());
    expect([w.status, p.status]).toEqual([200, 200]);
    expect(await statusOf(one.id)).toBe("withdrawn");
    expect(await statusOf(two.id)).toBe("finalist");
    expect(mail()).toEqual([expect.stringContaining("You're in! Two")]);
  });

  it("changes neither team when the replacement has withdrawn", async () => {
    const out = await app("finalist", { businessName: "Leaving" });
    const alt = await app("withdrawn", { businessName: "Gone" });
    const res = await promote({ withdrawnApplicationId: out.id, alternateApplicationId: alt.id });
    expect(res.status).toBe(409);
    expect(await statusOf(out.id)).toBe("finalist");
    expect(await statusOf(alt.id)).toBe("withdrawn");
    expect(mail()).toEqual([]);
  });

  it("replaces a withdrawn finalist in one step", async () => {
    const out = await app("finalist", { businessName: "Leaving", finalistConfirmed: true });
    const alt = await app("alternate", { businessName: "Next", alternateOrder: 1 });
    const res = await promote({ withdrawnApplicationId: out.id });
    expect(res.json).toMatchObject({ ok: true, promoted: { id: alt.id, status: "finalist" } });
    expect(await statusOf(out.id)).toBe("withdrawn");
    expect(mail()).toEqual([expect.stringContaining("You're in! Next")]);
  });
});

describe("emails", () => {
  it("go once, only to a team whose status changed", async () => {
    const a = await app("under_review");
    expect((await setStatus(a.id, "finalist")).json.emailed).toBe(true);
    const again = await setStatus(a.id, "finalist");
    expect(again.status).toBe(200);
    expect(again.json.emailed).toBe(false);
    await promote({ alternateApplicationId: a.id });
    expect(mail()).toEqual([expect.stringContaining("finalist")]);
  });

  it("still go to an alternate, a new alternate number and a team not selected", async () => {
    const a = await app("under_review");
    await setStatus(a.id, "alternate", { alternateOrder: 1 });
    await setStatus(a.id, "alternate", { alternateOrder: 2 });
    await setStatus(a.id, "alternate", { alternateOrder: 3, notify: false });
    await setStatus(a.id, "not_selected");
    expect(mail()).toEqual([
      expect.stringContaining("Alternate #1"),
      expect.stringContaining("Alternate #2"),
      expect.stringContaining("Screening Update"),
    ]);
  });
});
