import { beforeEach, describe, expect, it } from "vitest";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";

type User = { id: string; email: string; cookie: string };
let n = 0;
let p: { tenant: string };
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let team: Awaited<ReturnType<typeof makeApp>>;
let boss: User;
let ann: User;
let bob: User;

beforeEach(async () => {
  p = { tenant: `tj${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const lead = await verifiedUser(`lead${n}@school.edu`);
  team = await makeApp(cycle, lead.id, { status: "finalist", businessName: "Alpha", pitchOrder: 1 });
  ann = await verifiedUser(`ann${n}@school.edu`);
  bob = await verifiedUser(`bob${n}@school.edu`);
  await invite(ann.email, "Ann");
  await invite(bob.email, "Bob");
});

async function invite(email: string, displayName: string, isStandIn = false) {
  const { json } = await call(roster.POST, boss, p, { body: { email, displayName, role: "judge", isStandIn } });
  return json as { member: { id: string }; inviteUrl: string };
}
const open = (by: User, inviteUrl: string) =>
  call(accept, by, { token: inviteUrl.split("/").pop()! }, { method: "POST" });
/** Ann opens the invite sent to another address of theirs in the account they already use. */
async function second(isStandIn = false) {
  const { member, inviteUrl } = await invite(`ann${n}@home.test`, "Ann Home", isStandIn);
  expect((await open(ann, inviteUrl)).status).toBe(200);
  return member.id;
}
const save = (by: User, points: number) =>
  call(score, by, { ...p, applicationId: team.id }, {
    method: "PUT",
    body: { scores: Object.fromEntries(cycle.finalRubric.map((c) => [c.key, points])), submit: true },
  });
const total = (points: number) => points * cycle.finalRubric.length;
const entries = async () => (await call(roster.GET, boss, p)).json.roster as Record<string, unknown>[];
const entry = async (id: string) => (await entries()).find((r) => r.id === id)!;
const board = async () => {
  const { judges, leaderboard, missingScores } = (await call(deliberation, boss, p)).json;
  return {
    judges: judges as { name: string; removed?: boolean; otherEntries: string[] }[],
    names: judges.map((j: { name: string }) => j.name).sort(),
    row: leaderboard[0],
    missing: missingScores.flatMap((m: { judges: { name: string }[] }) => m.judges.map((j) => j.name)).sort(),
  };
};
const annsFirst = async () => (await entries()).find((r) => r.invitedEmail === ann.email)!.id as string;
const remove = (id: string) => call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${id}` });
const deactivate = (id: string) =>
  call(roster.PATCH, boss, p, { method: "PATCH", body: { id, isActive: false } });

describe("one account with two judge entries", () => {
  it("counts once in the average, the judge count and the missing scores", async () => {
    await second();
    expect(await board()).toMatchObject({ names: ["Ann", "Bob"], missing: ["Ann", "Bob"] });
    await save(ann, 5);
    await save(bob, 2);
    const { row, names } = await board();
    expect(names).toEqual(["Ann", "Bob"]);
    expect(row).toMatchObject({ averageScore: total(3.5), submittedJudgeCount: 2 });
    expect(row.judgeScores).toHaveLength(2);
  });

  it("is pointed out on the results page and on both roster entries", async () => {
    const other = await second();
    const ours = (await board()).judges.find((j) => j.name === "Ann")!;
    expect(ours.otherEntries).toEqual([`Ann Home (ann${n}@home.test)`]);
    expect((await entry(other)).sameJudge).toEqual({
      countsAs: "Ann", others: [{ name: "Ann", email: ann.email, isActive: true }],
    });
    expect((await entry(await annsFirst())).sameJudge).toEqual({
      countsAs: "Ann", others: [{ name: "Ann Home", email: `ann${n}@home.test`, isActive: true }],
    });
    for (const r of await entries()) if (r.userId !== ann.id) expect(r.sameJudge).toBeNull();
  });

  it("keeps the ordinary entry over a stand-in one, whichever came first", async () => {
    // Bob is a stand-in first, and then a judge as well.
    const [row] = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, bob.email));
    await call(roster.PATCH, boss, p, { method: "PATCH", body: { id: row.id, isStandIn: true } });
    expect((await board()).missing).toEqual(["Ann"]);
    const { inviteUrl } = await invite(`bob${n}@home.test`, "Bob Home");
    await open(bob, inviteUrl);
    await second(true);
    expect(await board()).toMatchObject({ names: ["Ann", "Bob Home"], missing: ["Ann", "Bob Home"] });
  });

  it("does not join invites that nobody has accepted", async () => {
    await invite(`late${n}@school.edu`, "Late");
    await invite(`later${n}@school.edu`, "Later");
    expect((await board()).missing).toEqual(["Ann", "Bob", "Late", "Later"]);
  });

  it("stays a judge, not a removed one, while either entry is active", async () => {
    const other = await second();
    await save(ann, 5);
    await save(bob, 2);
    await deactivate(await annsFirst());
    let now = await board();
    expect(now.names).toEqual(["Ann Home", "Bob"]);
    expect(now.judges.every((j) => !j.removed && j.otherEntries.length === 0)).toBe(true);
    expect(now.row).toMatchObject({ averageScore: total(3.5), submittedJudgeCount: 2 });
    expect((await entry(other)).sameJudge).toEqual({
      countsAs: "Ann Home", others: [{ name: "Ann", email: ann.email, isActive: false }],
    });
    // With both gone they are one removed judge, whose score still counts once.
    await remove(other);
    now = await board();
    expect(now.judges.filter((j) => j.removed)).toHaveLength(1);
    expect(now.row).toMatchObject({ averageScore: total(3.5), submittedJudgeCount: 2 });
    expect((await entry(await annsFirst())).sameJudge).toBeNull();
  });

  it("control: an invite nobody has accepted may be another person, so it is still listed", async () => {
    await invite(`ann${n}@home.test`, "Ann Home");
    expect(await board()).toMatchObject({ names: ["Ann", "Bob"], missing: ["Ann", "Ann Home", "Bob"] });
  });
});
