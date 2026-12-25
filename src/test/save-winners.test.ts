import { beforeEach, describe, expect, it } from "vitest";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type App = typeof s.applications.$inferSelect;
let n = 0;
let slug: string;
let admin: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeEach(async () => {
  slug = `winners${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "mentoring" });
  admin = await verifiedUser(`organizer${n}@school.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  lead = await verifiedUser(`lead${n}@student.edu`);
});

const app = (status: App["status"], more: Partial<App> = {}) => makeApp(cycle, lead.id, { status, ...more });
const row = async (id: string) => (await db.select().from(s.applications).where(eq(s.applications.id, id)))[0];

describe("saving winners", () => {
  const save = (body: object) =>
    call(results, admin, { tenant: slug }, {
      body: {
        cycleId: cycle.id, firstPlaceId: null, secondPlaceId: null, thirdPlaceId: null,
        peoplesChoiceId: null, publish: true, ...body,
      },
    });
  const state = async () => ({
    awards: (await db.select().from(s.applications).where(eq(s.applications.cycleId, cycle.id)))
      .map((a) => [a.id, a.awardRank, a.isPeoplesChoiceWinner]).sort(),
    published: (await db.select().from(s.cycles).where(eq(s.cycles.tenantId, cycle.tenantId))).map((c) => [c.id, c.resultsPublished]).sort(),
  });

  it("changes nothing when a winner has withdrawn", async () => {
    const [a, b] = [await app("finalist", { awardRank: "1st" }), await app("withdrawn")];
    const before = await state();
    for (const field of ["secondPlaceId", "peoplesChoiceId"]) {
      expect((await save({ firstPlaceId: a.id, [field]: b.id })).json.code).toBe("WINNER_NOT_FINALIST");
    }
    expect(await state()).toEqual(before);
  });

  it("changes nothing for a team in two places or a missing winner field", async () => {
    const a = await app("finalist");
    const before = await state();
    expect((await save({ firstPlaceId: a.id, thirdPlaceId: a.id })).status).toBe(400);
    expect((await save({ firstPlaceId: a.id, secondPlaceId: undefined })).status).toBe(400);
    expect(await state()).toEqual(before);
  });

  it("changes nothing in either cycle when another has become active", async () => {
    const a = await app("finalist");
    await db.update(s.cycles).set({ isActive: false }).where(eq(s.cycles.id, cycle.id));
    const next = await makeCycle(cycle.tenantId, { year: 2028 });
    const theirs = await makeApp(next, lead.id, { status: "finalist", awardRank: "1st" });
    await makeRole(next, admin.email, "admin", { userId: admin.id });
    const before = await state();
    expect((await save({ firstPlaceId: a.id })).json.code).toBe("CYCLE_CHANGED");
    expect(await state()).toEqual(before);
    expect((await row(theirs.id)).awardRank).toBe("1st");
  });

  it("control: a place together with People's Choice is saved", async () => {
    const [a, b] = [await app("finalist"), await app("finalist")];
    expect((await save({ firstPlaceId: a.id, thirdPlaceId: b.id, peoplesChoiceId: a.id })).status).toBe(200);
    expect(await row(a.id)).toMatchObject({ awardRank: "1st", isPeoplesChoiceWinner: true });
    expect(await row(b.id)).toMatchObject({ awardRank: "3rd", isPeoplesChoiceWinner: false });
  });
});
