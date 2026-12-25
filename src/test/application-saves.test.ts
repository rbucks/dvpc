import { rm } from "fs/promises";
import path from "path";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE, PATCH } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { POST as createApp } from "@/app/api/tenants/[tenant]/applications/route";
import { call, db, eq, makeApp, makeCycle, makeTenant, s, testState, verifiedUser } from "./helpers";
import { finish, makePdf, sendDeck, start, uploadDeck } from "./upload-steps";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let pdf: Uint8Array<ArrayBuffer>;

beforeEach(async () => {
  slug = `saves${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id);
  lead = await verifiedUser(`lead${n}@student.edu`);
  pdf ??= await makePdf();
});
afterAll(async () => {
  for (let i = 1; i <= n; i++) {
    await rm(path.resolve(".local-uploads", `saves${i}`), { recursive: true, force: true });
  }
});

type App = typeof s.applications.$inferSelect;
const params = (app: App) => ({ tenant: slug, id: app.id });
const patch = (app: App, body: unknown) => call(PATCH, lead, params(app), { method: "PATCH", body });
const row = async (app: App) =>
  (await db.select().from(s.applications).where(eq(s.applications.id, app.id)))[0];
const members = async (app: App) =>
  (await db.select().from(s.applicationMembers).where(eq(s.applicationMembers.applicationId, app.id)))
    .map((m) => m.email).sort();
const setPhase = `UPDATE cycles SET phase = $2 WHERE id = $1`;
const setStatus = `UPDATE applications SET status = $2 WHERE id = $1`;

/**
 * Another connection makes a change and holds it uncommitted while `request` runs.
 * It commits once `waiters` queries are waiting on the lock, or the request has answered.
 */
async function during<T>(
  sql: string,
  values: string[],
  request: () => Promise<T>,
  waiters = 1
): Promise<T> {
  const other = new Client(process.env.DATABASE_URL);
  const watch = new Client(process.env.DATABASE_URL);
  await other.connect();
  await watch.connect();
  try {
    await other.query("BEGIN");
    await other.query(sql, values);
    let settled = false;
    const pending = request().finally(() => (settled = true));
    pending.catch(() => {});
    for (let i = 0; i < 300 && !settled; i++) {
      const { rowCount } = await watch.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      );
      if ((rowCount ?? 0) >= waiters) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    await other.query("COMMIT");
    return await pending;
  } finally {
    await other.end();
    await watch.end();
  }
}

describe("a save that fails partway", () => {
  beforeEach(async () => {
    await db.$client.query(`
      CREATE OR REPLACE FUNCTION reject_member() RETURNS trigger AS $$
      BEGIN
        IF NEW.email = 'boom@example.com' THEN RAISE EXCEPTION 'simulated failure'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql;
      CREATE OR REPLACE TRIGGER reject_member BEFORE INSERT ON application_members
        FOR EACH ROW EXECUTE FUNCTION reject_member();`);
  });
  const team = [
    { fullName: "New Lead", email: "new@example.com", isLead: true },
    { fullName: "Boom", email: "boom@example.com" },
  ];

  it("leaves the entry, its status and its team as they were, and sends no receipt", async () => {
    const app = await makeApp(cycle, lead.id, { initialDeckUrl: "/deck.pdf" });
    await patch(app, { businessName: "Changed", members: team, submit: true }).catch(() => null);
    const after = await row(app);
    expect(after.businessName).toBe("Delta Grounds");
    expect(after.status).toBe("draft");
    expect(after.submittedAt).toBeNull();
    expect(await members(app)).toEqual(["founder@example.com"]);
    expect(testState.outbox.filter((m) => m.to === lead.email && /received|submi/i.test(m.subject))).toEqual([]);
  });

  it("does not leave a new entry without its team", async () => {
    await call(createApp, lead, { tenant: slug }, {
      body: { businessName: "Half", college: "DVC", enrollmentType: "credit", members: team },
    }).catch(() => null);
    expect(await db.select().from(s.applications).where(eq(s.applications.cycleId, cycle.id))).toEqual([]);
  });
});

describe("a status change made while the applicant is saving", () => {
  it("is not overwritten by an edit", async () => {
    const app = await makeApp(cycle, lead.id, { status: "submitted", submittedAt: new Date(), initialDeckUrl: "/deck.pdf" });
    const res = await during(setStatus, [app.id, "under_review"], () =>
      patch(app, { businessName: "Changed", members: [{ fullName: "X", email: "x@example.com" }] })
    );
    expect(res.status).toBe(403);
    const after = await row(app);
    expect(after.status).toBe("under_review");
    expect(after.businessName).toBe("Delta Grounds");
    expect(await members(app)).toEqual(["founder@example.com"]);
  });

  it("is not overwritten by a withdrawal", async () => {
    const app = await makeApp(cycle, lead.id, { status: "under_review" });
    const res = await during(setStatus, [app.id, "not_selected"], () => patch(app, { action: "withdraw" }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await row(app)).status).toBe("not_selected");
  });

  it("stops a finalist confirmation when the entry is no longer a finalist", async () => {
    const app = await makeApp(cycle, lead.id, { status: "finalist" });
    const res = await during(setStatus, [app.id, "withdrawn"], () => patch(app, { finalistAction: "confirm" }));
    expect(res.status).toBe(400);
    expect((await row(app)).finalistConfirmed).toBeFalsy();
  });

  it("stops a draft from being deleted once it is submitted", async () => {
    const app = await makeApp(cycle, lead.id);
    const res = await during(setStatus, [app.id, "submitted"], () =>
      call(DELETE, lead, params(app), { method: "DELETE" })
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await row(app))?.status).toBe("submitted");
  });

  it.each(deckSteps)("stops %s when the entry is no longer a finalist", async (_step, prepare) => {
    const app = await makeApp(cycle, lead.id, { status: "finalist" });
    const step = await prepare(app, "final");
    const res = await during(setStatus, [app.id, "withdrawn"], step);
    expect(res.status).toBe(403);
    expect((await row(app)).finalDeckUrl).toBeNull();
  });
});

const deck = (app: App, kind: "initial" | "final") => uploadDeck(lead, params(app), kind, pdf);
/** Changes something during each step of an upload that checks the entry. */
const deckSteps = [
  ["asking to upload", async (app: App, kind: "initial" | "final") => () => start(lead, params(app), kind)],
  ["attaching the file", async (app: App, kind: "initial" | "final") => {
    const uploadId = await sendDeck(lead, params(app), kind, pdf);
    return () => finish(lead, params(app), uploadId);
  }],
] as const;

describe("a lock that lands while the applicant is saving", () => {
  it("stops an edit", async () => {
    const app = await makeApp(cycle, lead.id);
    const res = await during(setPhase, [cycle.id, "screening"], () => patch(app, { businessName: "Late" }));
    expect(res.status).toBe(403);
    expect((await row(app)).businessName).toBe("Delta Grounds");
  });

  it("stops a new entry", async () => {
    const res = await during(setPhase, [cycle.id, "screening"], () =>
      call(createApp, lead, { tenant: slug }, {
        body: { businessName: "Late", college: "DVC", enrollmentType: "credit" },
      })
    );
    expect(res.status).toBe(403);
    expect(await db.select().from(s.applications).where(eq(s.applications.cycleId, cycle.id))).toEqual([]);
  });

  it.each([
    ["confirmation", { finalistAction: "confirm" }],
    ["withdrawal", { finalistAction: "withdraw" }],
    ["video link", { youtubeVideoUrl: "https://youtu.be/late" }],
  ])("stops a finalist %s once the final begins", async (_label, body) => {
    await db.update(s.cycles).set({ phase: "mentoring" }).where(eq(s.cycles.id, cycle.id));
    const app = await makeApp(cycle, lead.id, { status: "finalist" });
    const before = await row(app);
    const res = await during(setPhase, [cycle.id, "final"], () => patch(app, body));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await row(app)).toEqual(before);
  });

  it.each([
    ["initial", "submitted", "open", "screening"],
    ["final", "finalist", "mentoring", "final"],
  ] as const)("stops an %s deck upload", async (kind, status, from, to) => {
    for (const [, prepare] of deckSteps) {
      await db.update(s.cycles).set({ phase: from }).where(eq(s.cycles.id, cycle.id));
      const app = await makeApp(cycle, lead.id, { status, submittedAt: new Date() });
      const before = await row(app);
      const res = await during(setPhase, [cycle.id, to], await prepare(app, kind));
      expect(res.status).toBe(403);
      expect(await row(app)).toEqual(before);
    }
  });
});

describe("two saves at once", () => {
  it("keep one team list and send one receipt", async () => {
    const app = await makeApp(cycle, lead.id, { initialDeckUrl: "/deck.pdf" });
    testState.outbox.length = 0;
    const save = (who: string) =>
      patch(app, { submit: true, members: [{ fullName: who, email: `${who}@example.com`, isLead: true }] });
    const [a, b] = await during(
      `UPDATE applications SET updated_at = now() WHERE id = $1`,
      [app.id],
      () => Promise.all([save("ana"), save("bo")]),
      2
    );
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await members(app)).toHaveLength(1);
    expect(testState.outbox.filter((m) => m.to === lead.email)).toHaveLength(1);
  });
});

describe("ordinary saves", () => {
  it("still create, edit, submit, withdraw and delete", async () => {
    const created = await call(createApp, lead, { tenant: slug }, {
      body: { businessName: "Fresh", college: "DVC", enrollmentType: "credit" },
    });
    expect(created.status).toBe(201);
    const fresh = created.json.application as App;
    expect(await members(fresh)).toEqual([lead.email]);
    expect((await deck(fresh, "initial")).status).toBe(200);
    const submitted = await patch(fresh, {
      submit: true, summary: "S", ideaDescription: "D", courseEnrolledConfirmed: true, ipAgreementConfirmed: true,
      members: [{ fullName: "A", email: "a@example.com", isLead: true }, { fullName: "B", email: "b@example.com" }],
    });
    expect(submitted.json).toMatchObject({ application: { status: "submitted" } });
    expect(submitted.json.application.members).toHaveLength(2);
    expect((await patch(fresh, { action: "withdraw" })).json.application.status).toBe("withdrawn");
    const draft = await makeApp(cycle, lead.id);
    expect((await call(DELETE, lead, params(draft), { method: "DELETE" })).status).toBe(200);
    expect(await row(draft)).toBeUndefined();
  });
});
