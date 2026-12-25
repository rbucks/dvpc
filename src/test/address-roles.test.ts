import { beforeEach, describe, expect, it } from "vitest";
import { actAs, call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, signIn, signUp, verifiedUser } from "./helpers";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { GET as screening } from "@/app/api/tenants/[tenant]/screening/route";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";

type User = { id: string; email: string; cookie: string };
type Role = "admin" | "judge" | "screener";
let n = 0;
let p: { tenant: string };
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let team: Awaited<ReturnType<typeof makeApp>>;
let boss: User;

beforeEach(async () => {
  p = { tenant: `addr${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const lead = await verifiedUser(`lead${n}@school.edu`);
  team = await makeApp(cycle, lead.id, { status: "finalist", businessName: "Alpha" });
});

async function invite(name: string, role: Role = "judge") {
  const { status, json } = await call(roster.POST, boss, p, {
    body: { email: `${name}${n}@school.edu`, displayName: name, role },
  });
  expect(status).toBe(201);
  return json.member as { id: string; inviteToken: string };
}
const open = (by: User, token: string) => call(accept, by, { token }, { method: "POST" });
const save = (by: User, points: number) =>
  call(score, by, { ...p, applicationId: team.id }, {
    method: "PUT",
    body: { scores: Object.fromEntries(cycle.finalRubric.map((c) => [c.key, points])), submit: true },
  });
const total = (points: number) => points * cycle.finalRubric.length;
const board = async () => (await call(deliberation, boss, p)).json;
const rolesOf = async (user: User) => {
  actAs(user);
  return getTenantUserRoles((await getCurrentUser())!, cycle.tenantId, cycle.id);
};
const has = async (user: User, role: Role) => {
  const roles = await rolesOf(user);
  return { admin: roles.isAdmin, judge: roles.isJudge, screener: roles.isScreener }[role];
};

describe("an invite another account accepted", () => {
  it("gives the invited address no role, so no score is saved and then left out", async () => {
    const [ann, dan] = [await verifiedUser(`ann${n}@school.edu`), await verifiedUser(`dan${n}@school.edu`)];
    await invite("ann");
    await invite("dan");
    const forBob = await invite("bob");
    expect((await open(ann, forBob.inviteToken)).status).toBe(200);
    const bob = await verifiedUser(`bob${n}@school.edu`);
    expect((await call(judging, bob, p)).status).toBe(403);
    expect((await save(bob, 1)).status).toBe(403);
    await save(ann, 5);
    await save(dan, 4);
    expect((await board()).uncountedScores).toEqual([]);

    // Invited again after that entry is removed, Bob is a judge like the others.
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${forBob.id}` });
    await invite("bob");
    expect((await save(bob, 1)).status).toBe(200);
    const { leaderboard } = await board();
    expect(leaderboard[0]).toMatchObject({ submittedJudgeCount: 3, averageScore: Math.round((total(10) / 3) * 100) / 100 });
  });

  it.each(["admin", "judge", "screener"] as const)("belongs to the account that accepted it: %s", async (role) => {
    const holder = await verifiedUser(`holder${n}@home.test`);
    await makeRole(cycle, `asked${n}@school.edu`, role, { userId: holder.id, acceptedAt: new Date() });
    const asked = await verifiedUser(`asked${n}@school.edu`);
    expect([await has(holder, role), await has(asked, role)]).toEqual([true, false]);
  });

  it("removing it cancels only what the account that accepted it had sent", async () => {
    const holder = await verifiedUser(`holder${n}@home.test`);
    const asked = await verifiedUser(`asked${n}@school.edu`);
    const entry = await makeRole(cycle, asked.email, "admin", { userId: holder.id });
    await makeRole(cycle, `one${n}@school.edu`, "judge", { invitedBy: holder.id });
    await makeRole(cycle, `two${n}@school.edu`, "judge", { invitedBy: asked.id });
    const res = await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${entry.id}` });
    expect(res.json.cancelled.map((c: { email: string }) => c.email)).toEqual([`one${n}@school.edu`]);
  });
});

describe("a submitted score of an account that is not a judge", () => {
  it("is shown to the organizer until it counts", async () => {
    const carl = await verifiedUser(`carl${n}@school.edu`);
    const entry = await invite("carl");
    await save(carl, 3);
    expect((await board()).uncountedScores).toEqual([]);
    const [row] = await db.select().from(s.judgeScores).where(eq(s.judgeScores.judgeUserId, carl.id));
    await db.delete(s.cycleRoles).where(eq(s.cycleRoles.id, entry.id));
    let now = await board();
    expect(now.uncountedScores).toEqual([
      { businessName: "Alpha", account: expect.stringContaining(`(${carl.email})`) },
    ]);
    expect(now.leaderboard[0].averageScore).toBeNull();
    // A draft counts for nobody, so nothing is missing from the averages.
    await db.update(s.judgeScores).set({ isDraft: true }).where(eq(s.judgeScores.id, row.id));
    expect((await board()).uncountedScores).toEqual([]);
    await db.update(s.judgeScores).set({ isDraft: false }).where(eq(s.judgeScores.id, row.id));
    await invite("carl");
    now = await board();
    expect(now.uncountedScores).toEqual([]);
    expect(now.leaderboard[0].averageScore).toBe(total(3));
  });

  it("control: a removed judge's score still counts and is not listed", async () => {
    const carl = await verifiedUser(`carl${n}@school.edu`);
    const entry = await invite("carl");
    await save(carl, 3);
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${entry.id}` });
    const now = await board();
    expect(now.uncountedScores).toEqual([]);
    expect(now.leaderboard[0].averageScore).toBe(total(3));
  });
});

describe.each(["admin", "judge", "screener"] as const)("signing in at the invited address: %s", (role) => {
  it("works without the link, once the address is verified, and lasts", async () => {
    const entry = await invite("new", role);
    const person = await signUp(`new${n}@school.edu`);
    expect(await has(person, role)).toBe(false);
    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, person.id));
    expect(await has(person, role)).toBe(true);
    const again = { ...person, cookie: (await signIn(person.email)).cookie };
    const page = { admin: roster.GET, judge: judging, screener: screening }[role];
    expect((await call(page, again, p)).status).toBe(200);
    const [row] = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.id, entry.id));
    expect(row).toMatchObject({ userId: person.id, acceptedAt: expect.any(Date) });
  });

  it("holds from the moment the invite is made", async () => {
    const person = await verifiedUser(`new${n}@school.edu`);
    const [account] = await db.select().from(s.user).where(eq(s.user.id, person.id));
    await makeRole(cycle, person.email, role, { invitedBy: boss.id });
    const roles = await getTenantUserRoles(account, cycle.tenantId, cycle.id);
    expect(roles.cycleRolesList.map((r) => [r.role, r.userId])).toEqual([[role, null]]);
  });

  it("stops with Deactivate, and comes back with Reactivate", async () => {
    const person = await verifiedUser(`new${n}@school.edu`);
    const entry = await invite("new", role);
    const set = (isActive: boolean) =>
      call(roster.PATCH, boss, p, { method: "PATCH", body: { id: entry.id, isActive } });
    expect(await has(person, role)).toBe(true);
    await set(false);
    expect(await has(person, role)).toBe(false);
    await set(true);
    expect(await has(person, role)).toBe(true);
  });
});
