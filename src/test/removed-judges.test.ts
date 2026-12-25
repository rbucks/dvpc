import fs from "fs";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";
import { newId } from "@/lib/id";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";

type User = { id: string; email: string; cookie: string };
let n = 0;
let p: { tenant: string };
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let teams: Awaited<ReturnType<typeof makeApp>>[];
let boss: User;
let stays: User;
let leaves: User;

beforeEach(async () => {
  p = { tenant: `rj${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const lead = await verifiedUser(`lead${n}@school.edu`);
  teams = [
    await makeApp(cycle, lead.id, { status: "finalist", businessName: "Alpha", pitchOrder: 1 }),
    await makeApp(cycle, lead.id, { status: "finalist", businessName: "Beta", pitchOrder: 2 }),
  ];
  stays = await verifiedUser(`stays${n}@school.edu`);
  leaves = await verifiedUser(`leaves${n}@school.edu`);
  for (const [u, name] of [[stays, "Sam Stays"], [leaves, "Lee Leaves"]] as const) {
    await makeRole(cycle, u.email, "judge", { userId: u.id, displayName: name, acceptedAt: new Date() });
  }
});

const total = (points: number) => points * cycle.finalRubric.length;
const save = (by: User, team: number, points: number, submit = true) =>
  call(score, by, { ...p, applicationId: teams[team].id }, {
    method: "PUT",
    body: { scores: Object.fromEntries(cycle.finalRubric.map((c) => [c.key, points])), submit },
  });
const entry = async (u: User) =>
  (await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, u.email)))[0];
const ways = {
  removed: async (u: User) =>
    call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${(await entry(u)).id}` }),
  deactivated: async (u: User) =>
    call(roster.PATCH, boss, p, { method: "PATCH", body: { id: (await entry(u)).id, isActive: false } }),
};
const board = async () => {
  const { judges, leaderboard } = (await call(deliberation, boss, p)).json;
  const team = (name: string) => leaderboard.find((r: { businessName: string }) => r.businessName === name);
  const byName = (name: string) => judges.find((j: { name: string }) => j.name === name);
  const scoreOf = (row: { judgeScores: { judgeName: string }[] }, name: string) =>
    row.judgeScores.find((j) => j.judgeName === name);
  return { judges, alpha: team("Alpha"), beta: team("Beta"), byName, scoreOf };
};
const LEE = "Lee Leaves";

describe.each(Object.entries(ways))("a judge who was %s", (_how, leave) => {
  it("still counts where they submitted, marked, and nowhere else", async () => {
    await save(stays, 0, 4);
    await save(leaves, 0, 2);
    await save(stays, 1, 4);
    await save(leaves, 1, 1, false);
    const before = (await board()).alpha.averageScore;
    expect(before).toBe(total(3));
    expect((await leave(leaves)).status).toBe(200);

    const after = await board();
    expect(after.byName(LEE)).toMatchObject({ removed: true });
    expect(after.byName("Sam Stays").removed).toBeUndefined();
    expect(after.alpha).toMatchObject({ averageScore: before, submittedJudgeCount: 2 });
    expect(after.scoreOf(after.alpha, LEE)).toMatchObject({ removed: true, submitted: true, totalScore: total(2) });
    expect(after.beta).toMatchObject({ averageScore: total(4), submittedJudgeCount: 1, draftJudgeCount: 0 });
    expect(after.scoreOf(after.beta, LEE)).toMatchObject({ submitted: false, isDraft: false, totalScore: null });
    expect((await save(leaves, 0, 5)).status).toBe(403);
  });

  it("keeps the submitted score, not a draft saved after it", async () => {
    await save(leaves, 0, 4);
    await save(leaves, 0, 1, false);
    await leave(leaves);
    expect((await board()).alpha.averageScore).toBe(total(4));
  });

  it("is not listed if they only had drafts", async () => {
    await save(leaves, 0, 1, false);
    await leave(leaves);
    expect((await board()).judges).toMatchObject([{ name: "Sam Stays" }]);
  });

  it("is an ordinary judge again, with the same scores, when the same account comes back", async () => {
    await save(leaves, 0, 2);
    await save(leaves, 1, 3, false);
    await leave(leaves);
    await call(roster.POST, boss, p, { body: { email: leaves.email, role: "judge", displayName: LEE } });
    const back = await board();
    expect(back.judges).toHaveLength(2);
    expect(back.byName(LEE).removed).toBeUndefined();
    expect(back.alpha).toMatchObject({ averageScore: total(2), submittedJudgeCount: 1 });
    expect(back.beta.draftJudgeCount).toBe(1);
    expect((await save(leaves, 0, 5)).status).toBe(200);
    expect((await board()).alpha.averageScore).toBe(total(5));
  });
});

it("an organizer who is not a judge cannot save a score", async () => {
  const res = await save(boss, 0, 5);
  expect(res.status).toBe(403);
  expect(res.json.error).toContain("Only judges can score");
  expect(await db.select().from(s.judgeScores).where(eq(s.judgeScores.cycleId, cycle.id))).toEqual([]);
});

it("control: a judge removed only as a screener is not marked", async () => {
  const role = await makeRole(cycle, leaves.email, "screener", { userId: leaves.id });
  await save(leaves, 0, 2);
  await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${role.id}` });
  expect((await board()).byName(LEE).removed).toBeUndefined();
});

it("the migration names the judges of older scores, but not an organizer's own", async () => {
  const gone = await verifiedUser(`gone${n}@school.edu`);
  for (const u of [stays, gone, boss]) {
    await db.insert(s.judgeScores).values({
      id: newId("js"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: teams[0].id,
      judgeUserId: u.id, scores: {}, totalScore: 7, isDraft: false, submittedAt: new Date(),
    });
  }
  const [, ...updates] = fs
    .readFileSync("drizzle/0006_removed_judges.sql", "utf8")
    .split("--> statement-breakpoint");
  expect(updates).toHaveLength(2);
  for (const update of updates) await db.execute(sql.raw(update));
  const names = await db
    .select({ id: s.judgeScores.judgeUserId, name: s.judgeScores.judgeName })
    .from(s.judgeScores)
    .where(eq(s.judgeScores.cycleId, cycle.id));
  expect(Object.fromEntries(names.map((r) => [r.id, r.name]))).toEqual({
    [stays.id]: "Sam Stays",
    [gone.id]: "Test Person",
    [boss.id]: null,
  });
  const { judges } = await board();
  expect(judges.map((j: { name: string }) => j.name).sort()).toEqual([LEE, "Sam Stays", "Test Person"]);
});
