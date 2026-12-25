import { beforeEach, describe, expect, it } from "vitest";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser,
} from "./helpers";
import { newId } from "@/lib/id";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import JudgePage from "@/app/[tenant]/judge/page";

type User = { id: string; email: string; cookie: string };
let n = 0;
let p: { tenant: string };
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let team: Awaited<ReturnType<typeof makeApp>>;
let boss: User;
let judge: User;

beforeEach(async () => {
  p = { tenant: `jd${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  judge = await verifiedUser(`judge${n}@school.edu`);
  await makeRole(cycle, judge.email, "judge", { userId: judge.id });
  team = await makeApp(cycle, (await verifiedUser(`lead${n}@school.edu`)).id, { status: "finalist" });
});

/** Gives every criterion the same points. */
const all = (points: number) => Object.fromEntries(cycle.finalRubric.map((c) => [c.key, points]));
const total = (points: number) => points * cycle.finalRubric.length;
const save = async (points: number, submit: boolean, notes = `gave ${points}`) => {
  const res = await call(score, judge, { ...p, applicationId: team.id }, {
    method: "PUT", body: { scores: all(points), notes, submit },
  });
  expect(res.status, res.text).toBe(200);
  return res.json.score;
};
const row = async () => (await db.select().from(s.judgeScores).where(eq(s.judgeScores.applicationId, team.id)))[0];
const counted = async () =>
  (await call(deliberation, boss, p)).json.leaderboard[0] as { averageScore: number | null; submittedJudgeCount: number };

describe("saving a draft after submitting", () => {
  it("leaves the submitted score counting until the next submit", async () => {
    await save(4, true);
    const saved = await save(1, false);
    expect(saved).toMatchObject({ totalScore: total(4), isDraft: false, draft: { totalScore: total(1), notes: "gave 1" } });
    expect(await counted()).toMatchObject({ averageScore: total(4), submittedJudgeCount: 1 });

    await save(2, false);
    expect(await counted()).toMatchObject({ averageScore: total(4) });
    expect((await row()).draft).toMatchObject({ totalScore: total(2) });

    await save(3, true);
    expect(await counted()).toMatchObject({ averageScore: total(3), submittedJudgeCount: 1 });
    expect(await row()).toMatchObject({ draft: null, notes: "gave 3" });
  });

  it("can hold an unfinished draft", async () => {
    await save(4, true);
    const res = await call(score, judge, { ...p, applicationId: team.id }, {
      method: "PUT", body: { scores: { [cycle.finalRubric[0].key]: 2 }, submit: false },
    });
    expect(res.status).toBe(200);
    expect(await counted()).toMatchObject({ averageScore: total(4) });
  });

  it("shows the judge both, on the page and in the API", async () => {
    await save(4, true);
    await save(1, false);
    const expected = { totalScore: total(4), isDraft: false, draft: { totalScore: total(1) } };
    expect((await call(judging, judge, p)).json.finalists[0].myScore).toMatchObject(expected);
    actAs(judge);
    const props = findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient");
    expect((props!.finalists as { myScore: unknown }[])[0].myScore).toMatchObject(expected);
  });
});

it("control: a score never submitted is a draft and does not count", async () => {
  await save(4, false);
  await save(5, false);
  expect(await row()).toMatchObject({ isDraft: true, totalScore: total(5), draft: null });
  expect(await counted()).toMatchObject({ averageScore: null, submittedJudgeCount: 0 });
});

it("a score the old code withdrew stays a draft until the judge submits it", async () => {
  await db.insert(s.judgeScores).values({
    id: newId("js"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team.id,
    judgeUserId: judge.id, scores: all(1), totalScore: total(1), isDraft: true, submittedAt: new Date(),
  });
  expect(await counted()).toMatchObject({ averageScore: null });
  await save(2, false);
  expect(await counted()).toMatchObject({ averageScore: null });
  await save(2, true);
  expect(await counted()).toMatchObject({ averageScore: total(2) });
});

it.each([[false, 4], [true, 1]])("restoring a team keeps what the judge wrote last (later draft: %s)", async (withDraft, kept) => {
  await save(4, true);
  if (withDraft) await save(1, false);
  await db.update(s.applications).set({ status: "withdrawn" }).where(eq(s.applications.id, team.id));
  expect((await call(finalists, boss, p, { body: { action: "restore", applicationId: team.id } })).status).toBe(200);
  expect(await row()).toMatchObject({
    isDraft: true, submittedAt: null, draft: null, scores: all(kept), totalScore: total(kept), notes: `gave ${kept}`,
  });
});
