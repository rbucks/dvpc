import { beforeEach, describe, expect, it } from "vitest";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, testState, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type App = typeof s.applications.$inferSelect;
let n = 0;
let slug: string;
let admin: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeEach(async () => {
  slug = `subs${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "mentoring" });
  admin = await verifiedUser(`organizer${n}@school.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  lead = await verifiedUser(`lead${n}@student.edu`);
  testState.outbox.length = 0;
});

const act = (body: object, by = admin) => call(finalists, by, { tenant: slug }, { body });
const app = (status: App["status"], more: Partial<App> = {}) => makeApp(cycle, lead.id, { status, ...more });
const setStatus = (id: string, status: string, more = {}) =>
  act({ action: "set_status", applicationId: id, status, notify: true, ...more });
const row = async (id: string) => (await db.select().from(s.applications).where(eq(s.applications.id, id)))[0];

describe("an application that was never submitted", () => {
  const ways: Record<string, (id: string) => ReturnType<typeof act>> = {
    "Promote Finalist": (id) => setStatus(id, "finalist"),
    Alt: (id) => setStatus(id, "alternate", { alternateOrder: 1 }),
    "Promote Alternate": (id) => act({ action: "promote_alternate", alternateApplicationId: id }),
    "Not Selected": (id) => setStatus(id, "not_selected"),
    "under review": (id) => setStatus(id, "under_review"),
  };
  it.each(Object.entries(ways))("is refused by %s", async (_name, run) => {
    const draft = await app("draft");
    const res = await run(draft.id);
    expect(await row(draft.id)).toEqual(draft);
    expect(testState.outbox).toEqual([]);
    expect(res.status).toBe(409);
    expect(res.json.error).toMatch(/never submitted/);
  });

  it.each(["under_review", "alternate", "not_selected"] as const)(
    "is refused even if an earlier version moved it to %s",
    async (status) => {
      const odd = await app(status, { submittedAt: null });
      for (const run of [ways["Promote Finalist"], ways["Promote Alternate"]]) {
        expect((await run(odd.id)).status).toBe(409);
      }
      expect((await row(odd.id)).status).toBe(status);
      expect(testState.outbox).toEqual([]);
    }
  );

  it("is passed over when the next alternate is chosen automatically", async () => {
    await app("alternate", { alternateOrder: 1, submittedAt: null });
    const real = await app("alternate", { alternateOrder: 2 });
    expect((await act({ action: "promote_alternate" })).json.promoted.id).toBe(real.id);
    expect((await act({ action: "promote_alternate" })).status).toBe(400);
  });

  it("cannot be the team an alternate replaces", async () => {
    const draft = await app("draft");
    const alt = await app("alternate");
    expect((await act({ action: "promote_alternate", withdrawnApplicationId: draft.id })).status).toBe(409);
    expect([(await row(draft.id)).status, (await row(alt.id)).status]).toEqual(["draft", "alternate"]);
  });

  it("control: a submitted one is accepted", async () => {
    const real = await app("submitted");
    expect((await setStatus(real.id, "finalist")).status).toBe(200);
  });
});
