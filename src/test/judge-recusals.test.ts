import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { lockApplications } from "@/lib/application-lock";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser,
} from "./helpers";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { POST as recuse } from "@/app/api/tenants/[tenant]/judging/[applicationId]/recuse/route";
import JudgePage from "@/app/[tenant]/judge/page";

type User = { id: string; email: string; cookie: string };
let n = 0;
let p: { tenant: string };
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let alpha: Awaited<ReturnType<typeof makeApp>>;
let beta: Awaited<ReturnType<typeof makeApp>>;
let boss: User;
let ann: User;
let bob: User;

beforeEach(async () => {
  p = { tenant: `rc${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const lead = await verifiedUser(`lead${n}@school.edu`);
  alpha = await makeApp(cycle, lead.id, { status: "finalist", businessName: "Alpha", pitchOrder: 1 });
  beta = await makeApp(cycle, lead.id, { status: "finalist", businessName: "Beta", pitchOrder: 2 });
  ann = await verifiedUser(`ann${n}@school.edu`);
  bob = await verifiedUser(`bob${n}@school.edu`);
  await makeRole(cycle, ann.email, "judge", { userId: ann.id, displayName: "Ann" });
  await makeRole(cycle, bob.email, "judge", { userId: bob.id, displayName: "Bob" });
});

const save = (by: User, team: { id: string }, submit = true) =>
  call(score, by, { ...p, applicationId: team.id }, {
    method: "PUT", body: { scores: Object.fromEntries(cycle.finalRubric.map((c) => [c.key, 4])), submit },
  });
const stepBack = (by: User, team: { id: string }, reason = "I know them") =>
  call(recuse, by, { ...p, applicationId: team.id }, { body: { reason } });
type Missing = { businessName: string; judges: { name: string; why: string }[] };
const missing = async () => {
  const list = (await call(deliberation, boss, p)).json.missingScores as Missing[];
  return Object.fromEntries(list.map((m) => [
    m.businessName,
    m.judges.map((j) => (j.why === "no score" ? j.name : `${j.name}: ${j.why}`)).sort(),
  ]));
};

describe("missing scores", () => {
  it("are listed by team and judge until every judge has submitted", async () => {
    expect(await missing()).toEqual({ Alpha: ["Ann", "Bob"], Beta: ["Ann", "Bob"] });
    await save(ann, alpha);
    await save(ann, beta, false);
    await save(bob, beta);
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Ann: draft only"] });
    await save(bob, alpha);
    await save(ann, beta);
    expect(await missing()).toEqual({});
    // A later draft does not make a submitted score missing.
    await save(ann, beta, false);
    expect(await missing()).toEqual({});
  });

  it("name a judge who has not accepted, but not a stand-in who is not judging", async () => {
    await save(ann, alpha);
    await save(ann, beta);
    await save(bob, alpha);
    await save(bob, beta);
    await makeRole(cycle, `late${n}@school.edu`, "judge", { displayName: "Late" });
    const spare = await verifiedUser(`spare${n}@school.edu`);
    await makeRole(cycle, spare.email, "judge", { userId: spare.id, displayName: "Spare", isStandIn: true });
    const late = "Late: has not accepted the invite";
    expect(await missing()).toEqual({ Alpha: [late], Beta: [late] });
    await save(spare, alpha);
    expect(await missing()).toEqual({ Alpha: [late], Beta: [late, "Spare"] });
  });

  it("do not stop anyone from choosing or publishing winners", async () => {
    const res = await call(results, boss, p, {
      body: {
        cycleId: cycle.id, firstPlaceId: alpha.id, secondPlaceId: null, thirdPlaceId: null,
        peoplesChoiceId: null, publish: true,
      },
    });
    expect(res.status).toBe(200);
  });

  it("leave out a removed judge", async () => {
    const [row] = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, bob.email));
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${row.id}` });
    expect(await missing()).toEqual({ Alpha: ["Ann"], Beta: ["Ann"] });
  });
});

const publish = (on = true) =>
  call(results, boss, p, {
    body: {
      cycleId: cycle.id, firstPlaceId: alpha.id, secondPlaceId: null, thirdPlaceId: null,
      peoplesChoiceId: null, publish: on,
    },
  });
const scoresNow = () => db.select().from(s.judgeScores).where(eq(s.judgeScores.cycleId, cycle.id));
const recusalsNow = () => db.select().from(s.judgeRecusals).where(eq(s.judgeRecusals.cycleId, cycle.id));

describe("once results are published", () => {
  it("scores, drafts and recusals are refused, until the results go back to draft", async () => {
    await save(ann, alpha);
    const before = await scoresNow();
    expect((await publish()).status).toBe(200);
    for (const attempt of [save(ann, alpha), save(ann, alpha, false), save(bob, beta), stepBack(ann, alpha)]) {
      const res = await attempt;
      expect(res.status).toBe(409);
      expect(res.json).toMatchObject({ code: "RESULTS_PUBLISHED" });
      expect(res.json.error).toContain("judging is closed");
    }
    expect(await scoresNow()).toEqual(before);
    expect(await recusalsNow()).toEqual([]);

    expect((await publish(false)).status).toBe(200);
    expect((await save(bob, beta)).status).toBe(200);
    expect((await stepBack(ann, alpha)).status).toBe(200);
  });

  it("the judge page says so", async () => {
    const page = async () => {
      actAs(ann);
      return findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient")!.resultsPublished;
    };
    expect(await page()).toBe(false);
    await publish();
    expect(await page()).toBe(true);
    expect((await call(judging, ann, p)).json.cycle.resultsPublished).toBe(true);
  });

  it.each([
    ["score", () => save(ann, alpha)],
    ["draft", () => save(ann, alpha, false)],
    ["recusal", () => stepBack(ann, alpha)],
  ])("a %s sent while they are being published is refused", async (_what, send) => {
    let sent!: ReturnType<typeof send>;
    await db.transaction(async (tx) => {
      // The same locks and change as the results route.
      await lockApplications(tx, cycle.id);
      const [{ pid }] = (await tx.execute(sql`SELECT pg_backend_pid() AS pid`)).rows as { pid: number }[];
      sent = send();
      await vi.waitFor(async () => {
        const waiting = await db.execute(
          sql`SELECT 1 FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
        );
        expect(waiting.rows.length).toBeGreaterThan(0);
      }, { timeout: 10_000, interval: 20 });
      await tx.update(s.cycles).set({ resultsPublished: true }).where(eq(s.cycles.id, cycle.id));
    });
    expect((await sent).status).toBe(409);
    expect(await scoresNow()).toEqual([]);
    expect(await recusalsNow()).toEqual([]);
  });
});

describe("a submitted score removed by a recusal", () => {
  const removed = async () => (await call(deliberation, boss, p)).json.removedScores;

  it("is reported with its judge and team, also after they recuse again or leave", async () => {
    await save(ann, alpha);
    await save(bob, beta, false);
    expect(await removed()).toEqual([]);
    await stepBack(ann, alpha);
    // Bob had only a draft for Beta, and nothing for Alpha.
    await stepBack(bob, beta);
    await stepBack(bob, alpha);
    const ours = { businessName: "Alpha", judge: "Ann", known: true };
    expect(await removed()).toEqual([ours]);
    await stepBack(ann, alpha, "Another reason");
    expect(await removed()).toEqual([ours]);
    const [row] = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, ann.email));
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${row.id}` });
    expect(await removed()).toEqual([{ ...ours, judge: "Test Person" }]);
  });

  it("is unknown for a recusal made before this was recorded", async () => {
    await stepBack(ann, alpha);
    await db.update(s.judgeRecusals).set({ removedScore: null });
    expect(await removed()).toEqual([{ businessName: "Alpha", judge: "Ann", known: false }]);
  });
});

describe("a judge who recuses from a team", () => {
  it("owes it no score, and loses the one they had submitted", async () => {
    await save(ann, alpha);
    await save(ann, beta);
    await save(bob, alpha);
    expect((await stepBack(ann, alpha)).status).toBe(200);
    expect(await missing()).toEqual({ Beta: ["Bob"] });
    const { leaderboard } = (await call(deliberation, boss, p)).json;
    const row = leaderboard.find((r: { businessName: string }) => r.businessName === "Alpha");
    expect(row.submittedJudgeCount).toBe(1);
    expect(row.judgeScores.find((j: { judgeName: string }) => j.judgeName === "Ann"))
      .toMatchObject({ recusalReason: "I know them", submitted: false, totalScore: null });
    const kept = await db.select().from(s.judgeScores).where(eq(s.judgeScores.judgeUserId, ann.id));
    expect(kept.map((k) => k.applicationId)).toEqual([beta.id]);
  });

  it("cannot score it any more, even with a save already under way", async () => {
    const [, saved] = await Promise.all([stepBack(ann, alpha), save(ann, alpha)]);
    expect([200, 400]).toContain(saved.status);
    for (const submit of [true, false]) {
      const res = await save(ann, alpha, submit);
      expect(res.status).toBe(400);
      expect(res.json.error).toContain("recused");
    }
    expect(await db.select().from(s.judgeScores).where(eq(s.judgeScores.applicationId, alpha.id))).toEqual([]);
    expect((await save(ann, beta)).status).toBe(200);
  });

  it("sees it on the page and in the API", async () => {
    await stepBack(ann, alpha);
    actAs(ann);
    const props = findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient");
    for (const list of [props!.finalists, (await call(judging, ann, p)).json.finalists]) {
      expect((list as { recusalReason: string | null }[]).map((f) => f.recusalReason)).toEqual(["I know them", null]);
    }
    expect((await call(judging, bob, p)).json.finalists[0].recusalReason).toBeNull();
  });

  it("stays recused after being removed and invited again", async () => {
    await stepBack(ann, alpha);
    const [row] = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, ann.email));
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${row.id}` });
    await call(roster.POST, boss, p, { body: { email: ann.email, role: "judge" } });
    expect((await save(ann, alpha)).status).toBe(400);
    expect((await save(ann, beta)).status).toBe(200);
  });

  it("must be a judge of this cycle, give a reason, and pick a finalist", async () => {
    expect((await stepBack(boss, alpha)).status).toBe(403);
    expect((await stepBack(ann, alpha, "  x  ")).status).toBe(400);
    expect((await stepBack(ann, { id: "nope" })).status).toBe(404);
    await db.update(s.applications).set({ status: "submitted" }).where(eq(s.applications.id, beta.id));
    expect((await stepBack(ann, beta)).status).toBe(404);
    expect(await db.select().from(s.judgeRecusals).where(eq(s.judgeRecusals.cycleId, cycle.id))).toEqual([]);
  });
});
