import { beforeEach, expect, it } from "vitest";
import { POST as autoAssign } from "@/app/api/tenants/[tenant]/admin/screening/auto-assign/route";
import { GET as leaderboard } from "@/app/api/tenants/[tenant]/admin/screening/leaderboard/route";
import { DELETE as rosterDelete, PATCH as rosterPatch } from "@/app/api/tenants/[tenant]/admin/roster/route";
import { newId } from "@/lib/id";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let boss: User;
let app: typeof s.applications.$inferSelect;
let panel: { user: User; role: typeof s.cycleRoles.$inferSelect }[];
let cycle: Awaited<ReturnType<typeof makeCycle>>;

async function addScreener() {
  const user = await verifiedUser(`scr${++n}@school.edu`);
  const role = await makeRole(cycle, user.email, "screener", { userId: user.id, acceptedAt: new Date() });
  return { user, role };
}
const p = () => ({ tenant: slug });
const assign = () => call(autoAssign, boss, p(), { method: "POST" });
const assignments = () =>
  db.select().from(s.screeningAssignments).where(eq(s.screeningAssignments.applicationId, app.id));
const boardRow = async () => (await call(leaderboard, boss, p())).json.leaderboard[0];

async function review(assignmentId: string, isDraft: boolean) {
  await db.insert(s.screeningScores).values({
    id: newId("ss"), assignmentId, scores: { a: 5 }, totalScore: 5, notes: "kept", isDraft,
    submittedAt: isDraft ? null : new Date(),
  });
}

beforeEach(async () => {
  slug = `rev${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "screening" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await db.insert(s.tenantMemberships).values({
    id: newId("tm"), tenantId: tenant.id, userId: boss.id, role: "tenant_admin",
  });
  const lead = await verifiedUser(`lead${n}@student.edu`);
  app = await makeApp(cycle, lead.id, { status: "submitted", submittedAt: new Date() });
  panel = [await addScreener(), await addScreener()];
  expect((await assign()).json.createdCount).toBe(2);
});

const removals: [string, (roleId: string) => ReturnType<typeof call>][] = [
  ["removed", (id) => call(rosterDelete, boss, p(), { method: "DELETE", search: `?id=${id}` })],
  ["deactivated", (id) => call(rosterPatch, boss, p(), { method: "PATCH", body: { id, isActive: false } })],
];

it.each(removals)("replaces a %s screener who had not started", async (_label, remove) => {
  const spare = await addScreener();
  expect((await remove(panel[0].role.id)).status).toBe(200);
  expect((await assign()).json.createdCount).toBe(1);
  expect((await assignments()).map((a) => a.screenerUserId)).toContain(spare.user.id);
  expect((await boardRow()).assignedCount).toBe(2);
});

it("replaces a removed screener whose review is only a draft, and keeps the draft", async () => {
  const spare = await addScreener();
  const mine = (await assignments()).find((a) => a.screenerUserId === panel[0].user.id)!;
  await review(mine.id, true);
  await removals[0][1](panel[0].role.id);
  expect((await assign()).json.createdCount).toBe(1);
  expect((await assignments()).map((a) => a.screenerUserId)).toContain(spare.user.id);
  expect(await db.select().from(s.screeningScores).where(eq(s.screeningScores.assignmentId, mine.id))).toHaveLength(1);
});

it("keeps a removed screener's completed review and does not replace it", async () => {
  await addScreener();
  const mine = (await assignments()).find((a) => a.screenerUserId === panel[0].user.id)!;
  await review(mine.id, false);
  await removals[0][1](panel[0].role.id);
  expect((await assign()).json.createdCount).toBe(0);
  const row = await boardRow();
  expect(row.reviewCount).toBe(1);
  expect(row.assignedCount).toBe(2);
});

it("does not add anyone while both screeners are active, and settles after one replacement", async () => {
  await addScreener();
  expect((await assign()).json.createdCount).toBe(0);
  await removals[0][1](panel[0].role.id);
  expect((await assign()).json.createdCount).toBe(1);
  expect((await assign()).json.createdCount).toBe(0);
});
