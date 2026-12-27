import fs from "fs/promises";
import path from "path";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { POST as judgeRecuse } from "@/app/api/tenants/[tenant]/judging/[applicationId]/recuse/route";
import { POST as screenerRecuse } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/recuse/route";
import { GET as upload } from "@/app/api/uploads/[...key]/route";
import JudgePage from "@/app/[tenant]/judge/page";
import { lockApplications } from "@/lib/application-lock";
import { newId } from "@/lib/id";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, renderedText, s, verifiedUser,
} from "./helpers";

// A recusal made as a screener also holds for the live final.

type User = { id: string; email: string; cookie: string };
type Team = Awaited<ReturnType<typeof makeApp>>;
type Cycle = Awaited<ReturnType<typeof makeCycle>>;
let n = 0;
let p: { tenant: string };
let cycle: Cycle;
let alpha: Team;
let beta: Team;
let boss: User;
let ann: User;
let bob: User;
const REASON = "Taught the founder";
const deck = (name: string) => `/api/uploads/${p.tenant}/${name}.pdf`;

beforeEach(async () => {
  p = { tenant: `carry${++n}` };
  cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const lead = await verifiedUser(`lead${n}@school.edu`);
  await fs.mkdir(path.join(LOCAL_UPLOAD_ROOT, p.tenant), { recursive: true });
  const team = async (businessName: string, pitchOrder: number) => {
    await fs.writeFile(path.join(LOCAL_UPLOAD_ROOT, p.tenant, `${businessName}.pdf`), "%PDF-");
    return makeApp(cycle, lead.id, { status: "finalist", businessName, pitchOrder, finalDeckUrl: deck(businessName) });
  };
  alpha = await team("Alpha", 1);
  beta = await team("Beta", 2);
  ann = await verifiedUser(`ann${n}@school.edu`);
  bob = await verifiedUser(`bob${n}@school.edu`);
  await makeRole(cycle, bob.email, "judge", { userId: bob.id, displayName: "Bob" });
});
afterAll(async () => {
  for (let i = 1; i <= n; i++) await fs.rm(path.join(LOCAL_UPLOAD_ROOT, `carry${i}`), { recursive: true, force: true });
});

const judgeEntry = (who: User, more = {}) =>
  makeRole(cycle, who.email, "judge", { userId: who.id, displayName: "Ann", ...more });
const screenerEntry = (who: User) => makeRole(cycle, who.email, "screener", { userId: who.id });
async function assign(who: User, team: Team = alpha, c: Cycle = cycle) {
  const id = newId("sa");
  await db.insert(s.screeningAssignments).values({
    id, tenantId: c.tenantId, cycleId: c.id, applicationId: team.id, screenerUserId: who.id,
  });
  return id;
}
const stepBack = (who: User, assignmentId: string, reason = REASON) =>
  call(screenerRecuse, who, { ...p, assignmentId }, { body: { reason } });
/** The person recuses from Alpha as a screener. */
async function recuse(who: User) {
  await screenerEntry(who);
  const id = await assign(who);
  expect((await stepBack(who, id)).status).toBe(200);
  return id;
}
const stepBackAsJudge = (who: User, reason: string, team = alpha) =>
  call(judgeRecuse, who, { ...p, applicationId: team.id }, { body: { reason } });
const save = (who: User, team: { id: string }, points = 4, submit = true) =>
  call(score, who, { ...p, applicationId: team.id }, {
    method: "PUT",
    body: { scores: Object.fromEntries(cycle.finalRubric.map((c) => [c.key, points])), submit },
  });
const total = (points: number) => points * cycle.finalRubric.length;
const open = async (who: User, team: string) =>
  (await call(upload, who, { key: [p.tenant, `${team}.pdf`] })).status;
const board = async () => (await call(deliberation, boss, p)).json;
const missing = async () =>
  Object.fromEntries(
    ((await board()).missingScores as { businessName: string; judges: { name: string }[] }[])
      .map((m) => [m.businessName, m.judges.map((j) => j.name).sort()])
  );
const finalScores = (who: User) => db.select().from(s.judgeScores).where(eq(s.judgeScores.judgeUserId, who.id));
type Shown = { businessName: string; deckUrl: string | null; recusalReason: string | null; recusedAsScreener: boolean; myScore: unknown };
/** What the judge page and the list behind it send this person. */
const shown = async (who: User) => {
  actAs(who);
  const page = findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient")!.finalists;
  return [page, (await call(judging, who, p)).json.finalists] as Shown[][];
};

/** Alpha is closed to this judge in every way, and Beta is not. */
async function expectHeld(who: User) {
  for (const [first, second] of await shown(who)) {
    expect(first).toMatchObject({ businessName: "Alpha", deckUrl: null, recusalReason: REASON, recusedAsScreener: true, myScore: null });
    expect(second).toMatchObject({ businessName: "Beta", deckUrl: deck("Beta"), recusalReason: null, recusedAsScreener: false });
  }
  expect([await open(who, "Alpha"), await open(who, "Beta")]).toEqual([403, 200]);
  for (const submit of [true, false]) {
    const res = await save(who, alpha, 4, submit);
    expect(res.status).toBe(400);
    expect(res.json.error).toContain("recused yourself from this team as a screener");
  }
  expect((await finalScores(who)).filter((x) => x.applicationId === alpha.id)).toEqual([]);
  expect((await save(who, beta)).status).toBe(200);
}

describe("a screener who recused from a team", () => {
  it("cannot open its deck, draft or score it as a judge they become later", async () => {
    await recuse(ann);
    await judgeEntry(ann);
    await expectHeld(ann);
  });

  it("cannot either if they were a judge already", async () => {
    await judgeEntry(ann);
    await recuse(ann);
    await expectHeld(ann);
  });

  it("cannot either once their account accepts an invite sent to another address", async () => {
    await recuse(ann);
    const { json } = await call(roster.POST, boss, p, {
      body: { email: `ann${n}@home.test`, displayName: "Ann", role: "judge" },
    });
    // Nobody has accepted yet, so nobody knows whose entry it is.
    expect(await missing()).toEqual({ Alpha: ["Ann", "Bob"], Beta: ["Ann", "Bob"] });
    expect((await call(accept, ann, { token: json.member.inviteToken }, { method: "POST" })).status).toBe(200);
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Ann", "Bob"] });
    await expectHeld(ann);
  });

  it("cannot either with two judge entries, one of them as a stand-in", async () => {
    await recuse(ann);
    await judgeEntry(ann, { isStandIn: true });
    await makeRole(cycle, `ann${n}@home.test`, "judge", { userId: ann.id, displayName: "Ann" });
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Ann", "Bob"] });
    await expectHeld(ann);
  });

  it("cannot either after being removed and invited again in both roles", async () => {
    await recuse(ann);
    await judgeEntry(ann);
    const entries = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.userId, ann.id));
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect((await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${e.id}` })).status).toBe(200);
    }
    for (const role of ["judge", "screener"]) {
      expect((await call(roster.POST, boss, p, { body: { email: ann.email, displayName: "Ann", role } })).status).toBe(201);
    }
    await expectHeld(ann);
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Bob"] });
  });

  it("cannot score it as a judge who is also an organizer, who can still open decks", async () => {
    await judgeEntry(boss);
    await recuse(boss);
    expect((await save(boss, alpha)).status).toBe(400);
    expect((await save(boss, beta)).status).toBe(200);
    for (const [first] of await shown(boss)) expect(first).toMatchObject({ recusalReason: REASON, deckUrl: null });
    expect(await open(boss, "Alpha")).toBe(200);
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Bob"] });
  });
});

describe("the organizer", () => {
  it("sees the recusal, is not told of a missing score, and gets averages without it", async () => {
    await judgeEntry(ann);
    await recuse(ann);
    await save(bob, alpha, 3);
    await save(bob, beta, 3);
    await save(ann, beta, 5);
    const { leaderboard, missingScores, removedScores } = await board();
    const row = leaderboard.find((r: { businessName: string }) => r.businessName === "Alpha");
    expect(row).toMatchObject({ submittedJudgeCount: 1, averageScore: total(3) });
    expect(row.judgeScores.find((j: { judgeName: string }) => j.judgeName === "Ann"))
      .toMatchObject({ recusalReason: REASON, recusedAsScreener: true, submitted: false, totalScore: null });
    expect(leaderboard.find((r: { businessName: string }) => r.businessName === "Beta"))
      .toMatchObject({ submittedJudgeCount: 2, averageScore: total(4) });
    expect([missingScores, removedScores]).toEqual([[], []]);
  });

  it("is told of a submitted final score the recusal deleted, also after they leave", async () => {
    const entry = await judgeEntry(ann);
    await save(ann, alpha, 5);
    await save(ann, beta, 5);
    const id = await recuse(ann);
    expect((await finalScores(ann)).map((x) => x.applicationId)).toEqual([beta.id]);
    const ours = { businessName: "Alpha", judge: "Ann", known: true };
    expect((await board()).removedScores).toEqual([ours]);
    // Recusing again changes the reason only.
    await stepBack(ann, id, "Another reason");
    expect((await board()).removedScores).toEqual([ours]);
    expect((await shown(ann))[0][0].recusalReason).toBe("Another reason");
    await call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${entry.id}` });
    expect((await board()).removedScores).toEqual([ours]);
  });

  it("is not told of a final draft, which is deleted too", async () => {
    await judgeEntry(ann);
    await save(ann, alpha, 5, false);
    await recuse(ann);
    expect(await finalScores(ann)).toEqual([]);
    expect((await board()).removedScores).toEqual([]);
  });

  it("does not get a score counted that was given before the recusal held for the final", async () => {
    await judgeEntry(ann);
    await recuse(ann);
    await save(bob, alpha, 3);
    await db.insert(s.judgeScores).values({
      id: newId("js"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: alpha.id,
      judgeUserId: ann.id, scores: {}, totalScore: total(5), isDraft: false, submittedAt: new Date(),
    });
    const { leaderboard, removedScores, uncountedScores } = await board();
    expect(leaderboard[0]).toMatchObject({ businessName: "Alpha", submittedJudgeCount: 1, averageScore: total(3) });
    expect(removedScores).toEqual([{ businessName: "Alpha", judge: "Ann", known: true }]);
    expect(uncountedScores).toEqual([]);
    for (const [first] of await shown(ann)) expect(first.myScore).toBeNull();
  });
});

describe("who and what it does not reach", () => {
  it("leaves other judges and other teams alone, and tells other people nothing", async () => {
    await judgeEntry(ann);
    await save(bob, alpha);
    await recuse(ann);
    expect(await finalScores(bob)).toHaveLength(1);
    expect((await save(bob, alpha, 5)).status).toBe(200);
    expect(await open(bob, "Alpha")).toBe(200);
    actAs(bob);
    const seen = renderedText(await JudgePage({ params: Promise.resolve(p) })) + (await call(judging, bob, p)).text;
    for (const secret of [REASON, ann.id, ann.email]) expect(seen).not.toContain(secret);
  });

  it("shows a judge their own recusal and nothing else from screening", async () => {
    const carol = await verifiedUser(`carol${n}@school.edu`);
    await db.update(s.user).set({ name: "Carol Screener" }).where(eq(s.user.id, carol.id));
    await db.insert(s.screeningScores).values({
      id: newId("sc"), assignmentId: await assign(carol), scores: {}, totalScore: 37, notes: "carol's notes",
      isDraft: false, submittedAt: new Date(),
    });
    await db.update(s.screeningAssignments).set({ status: "recused", recusalReason: "carol's reason" })
      .where(eq(s.screeningAssignments.id, await assign(carol, beta)));
    await judgeEntry(ann);
    await recuse(ann);
    actAs(ann);
    const seen = renderedText(await JudgePage({ params: Promise.resolve(p) })) + (await call(judging, ann, p)).text;
    expect(seen).toContain(REASON);
    for (const secret of ["Carol", carol.id, "carol's"]) expect(seen).not.toContain(secret);
  });

  it("does not carry over from another year or another school", async () => {
    await judgeEntry(ann);
    const other = await makeTenant(`${p.tenant}other`);
    for (const c of [
      await makeCycle(cycle.tenantId, { isActive: false, year: 2026 }),
      await makeCycle(other.id),
    ]) {
      const team = await makeApp(c, boss.id, { businessName: "Alpha", status: "finalist" });
      await db.update(s.screeningAssignments).set({ status: "recused", recusalReason: REASON })
        .where(eq(s.screeningAssignments.id, await assign(ann, team, c)));
    }
    for (const list of await shown(ann)) expect(list.map((f) => f.recusalReason)).toEqual([null, null]);
    expect((await save(ann, alpha)).status).toBe(200);
    expect(await open(ann, "Alpha")).toBe(200);
    expect(await missing()).toEqual({ Alpha: ["Bob"], Beta: ["Ann", "Bob"] });
  });
});

describe("at the same moment as a final score", () => {
  it.each([true, false])("either order leaves no score (submitted: %s)", async (submit) => {
    await judgeEntry(ann);
    await screenerEntry(ann);
    const id = await assign(ann);
    const requests = [() => stepBack(ann, id), () => save(ann, alpha, 4, submit)];
    for (const order of [requests, [...requests].reverse()]) {
      let sent!: ReturnType<typeof save>[];
      await db.transaction(async (tx) => {
        await lockApplications(tx, cycle.id);
        const waiting = async (count: number) =>
          vi.waitFor(async () => {
            const { rows } = await db.execute(
              sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`
            );
            expect(rows.length).toBe(count);
          }, { timeout: 10_000, interval: 20 });
        sent = [order[0]()];
        await waiting(1);
        sent.push(order[1]());
        await waiting(2);
      });
      const statuses = (await Promise.all(sent)).map((r) => r.status);
      const [first] = order === requests ? [requests[0]] : [requests[1]];
      expect(statuses).toEqual(first === requests[0] ? [200, 400] : [200, 200]);
      expect(await finalScores(ann)).toEqual([]);
      const told = first === requests[1] && submit ? [{ businessName: "Alpha", judge: "Ann", known: true }] : [];
      expect((await board()).removedScores).toEqual(told);
      await undo("screener", id);
    }
  });
});

describe("once results are published", () => {
  const publish = (on: boolean) =>
    call(results, boss, p, {
      body: { cycleId: cycle.id, firstPlaceId: alpha.id, secondPlaceId: null, thirdPlaceId: null, peoplesChoiceId: null, publish: on },
    });

  it("a recusal that would delete a final score is refused, and changes nothing", async () => {
    await judgeEntry(ann);
    await save(ann, alpha);
    await screenerEntry(ann);
    const id = await assign(ann);
    await publish(true);
    const res = await stepBack(ann, id);
    expect([res.status, res.json.code]).toEqual([409, "RESULTS_PUBLISHED"]);
    expect(await finalScores(ann)).toHaveLength(1);
    const [row] = await db.select().from(s.screeningAssignments).where(eq(s.screeningAssignments.id, id));
    expect(row).toMatchObject({ status: "assigned", recusalReason: null });
    await publish(false);
    expect((await stepBack(ann, id)).status).toBe(200);
  });

  it("any other is still recorded", async () => {
    await judgeEntry(ann);
    await publish(true);
    await recuse(ann);
  });
});

/** The statements the runbook gives for the database, as they are written there. */
async function runbook() {
  const text = await fs.readFile("RUNBOOK.md", "utf8");
  const blocks = [...text.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
  const only = (part: string) => {
    const found = blocks.filter((b) => b.includes(part));
    expect(found, part).toHaveLength(1);
    return found[0];
  };
  return {
    list: only("AS recused_as"),
    judge: only("DELETE FROM judge_recusals WHERE id"),
    screener: only("UPDATE screening_assignments"),
  };
}
/** Runs a change as it is written there, and then the COMMIT or ROLLBACK that is typed by hand. */
async function undo(role: "judge" | "screener", id: string, end: "COMMIT" | "ROLLBACK" = "COMMIT") {
  const block = (await runbook())[role].replace("<id from the list>", id);
  const results = (await db.execute(sql.raw(`${block}${end};`))) as unknown as { command: string; rowCount: number | null }[];
  expect(results.map((r) => r.command)).toEqual(["BEGIN", role === "judge" ? "DELETE" : "UPDATE", end]);
  expect(results[1].rowCount).toBe(1);
}
async function listed() {
  const query = (await runbook()).list.replaceAll("'4cd'", `'${p.tenant}'`);
  return (await db.execute(sql.raw(query))).rows as { recused_as: "judge" | "screener"; id: string; reason: string }[];
}

describe("undoing a mistaken recusal as the runbook says", () => {
  it("opens the team again for the final, without the deleted score or its notice", async () => {
    await judgeEntry(ann);
    await save(ann, alpha, 5);
    const id = await recuse(ann);
    expect(await listed()).toMatchObject([{ recused_as: "screener", id, reason: REASON }]);
    await undo("screener", id);
    for (const [first] of await shown(ann)) {
      expect(first).toMatchObject({ recusalReason: null, deckUrl: deck("Alpha"), myScore: null });
    }
    expect(await open(ann, "Alpha")).toBe(200);
    expect((await board()).removedScores).toEqual([]);
    expect(await missing()).toEqual({ Alpha: ["Ann", "Bob"], Beta: ["Ann", "Bob"] });
    expect((await save(ann, alpha)).status).toBe(200);
  });

  it.each([
    ["judge", "screener"],
    ["screener", "judge"],
  ] as const)("ends only the one that is undone: %s first", async (first, second) => {
    await judgeEntry(ann);
    expect((await stepBackAsJudge(ann, "said as a judge")).status).toBe(200);
    await recuse(ann);
    const both = await listed();
    expect(both.map((r) => [r.recused_as, r.reason])).toEqual([["judge", "said as a judge"], ["screener", REASON]]);
    // The reason they gave as a judge comes first while both hold.
    expect((await shown(ann))[0][0]).toMatchObject({ recusalReason: "said as a judge", recusedAsScreener: false });
    // Until COMMIT is typed, nothing is saved.
    for (const { recused_as, id } of both) await undo(recused_as, id, "ROLLBACK");
    expect(await listed()).toEqual(both);
    await undo(first, both.find((r) => r.recused_as === first)!.id);
    expect((await save(ann, alpha)).status).toBe(400);
    expect(await open(ann, "Alpha")).toBe(403);
    expect((await shown(ann))[0][0].recusalReason).toBe(second === "judge" ? "said as a judge" : REASON);
    await undo(second, both.find((r) => r.recused_as === second)!.id);
    expect((await save(ann, alpha)).status).toBe(200);
  });

  it("keeps one they also made as a judge after the screening recusal deleted a score", async () => {
    await judgeEntry(ann);
    await save(ann, alpha);
    const id = await recuse(ann);
    expect((await stepBackAsJudge(ann, "said as a judge")).status).toBe(200);
    await undo("screener", id);
    expect(await listed()).toMatchObject([{ recused_as: "judge", reason: "said as a judge" }]);
    expect((await save(ann, alpha)).status).toBe(400);
  });
});
