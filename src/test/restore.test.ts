import { beforeEach, describe, expect, it } from "vitest";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { PATCH as saveApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { PUT as judge } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { newId } from "@/lib/id";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, testState, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type App = typeof s.applications.$inferSelect;
let n = 0;
let slug: string;
let admin: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeEach(async () => {
  slug = `restore${++n}`;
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

describe("Restore", () => {
  const restore = (id: string, by = admin) => act({ action: "restore", applicationId: id }, by);

  it("returns a finalist that withdrew to under review, with nothing left from before", async () => {
    const team = await app("finalist", {
      pitchOrder: 3, alternateOrder: 2, finalistConfirmed: true, finalistConfirmedAt: new Date(),
      awardRank: "1st", isPeoplesChoiceWinner: true, finalDeckUrl: "/api/uploads/x.pdf",
      youtubeVideoUrl: "https://youtu.be/x",
    });
    const judgeUser = await verifiedUser(`judge${n}@school.edu`);
    await makeRole(cycle, judgeUser.email, "judge", { userId: judgeUser.id });
    const scores = Object.fromEntries(cycle.finalRubric.map((c) => [c.key, 5]));
    const score = () =>
      call(judge, judgeUser, { tenant: slug, applicationId: team.id }, { method: "PUT", body: { scores, submit: true } });
    expect((await score()).status).toBe(200);
    await db.insert(s.audienceVotes).values({
      id: newId("v"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team.id,
      voterTokenHash: newId("h"),
    });
    const [assignment] = await db.insert(s.screeningAssignments).values({
      id: newId("sa"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team.id,
      screenerUserId: judgeUser.id,
    }).returning();
    await db.insert(s.screeningScores).values({
      id: newId("ss"), assignmentId: assignment.id, scores: {}, totalScore: 40, isDraft: false,
      submittedAt: new Date(),
    });
    await call(saveApp, lead, { tenant: slug, id: team.id }, { method: "PATCH", body: { finalistAction: "withdraw" } });
    testState.outbox.length = 0;

    expect((await restore(team.id)).status).toBe(200);
    expect(testState.outbox).toEqual([]);
    const cleared = {
      pitchOrder: null, alternateOrder: null, finalistConfirmed: null, finalistConfirmedAt: null,
      awardRank: null, isPeoplesChoiceWinner: false, decisionEmail: null,
    };
    expect(await row(team.id)).toMatchObject({
      ...cleared, status: "under_review", submittedAt: team.submittedAt,
      finalDeckUrl: team.finalDeckUrl, youtubeVideoUrl: team.youtubeVideoUrl,
    });
    const [screening] = await db.select().from(s.screeningScores).where(eq(s.screeningScores.assignmentId, assignment.id));
    expect(screening).toMatchObject({ totalScore: 40, isDraft: false });

    // A screen from before the withdrawal cannot write the old place back.
    await act({ action: "set_pitch_order", order: [team.id] });
    expect((await row(team.id)).pitchOrder).toBeNull();

    expect((await setStatus(team.id, "finalist")).json.emailed).toBe(true);
    expect(await row(team.id)).toMatchObject({ ...cleared, status: "finalist", decisionEmail: expect.anything() });
    const view = (await call(deliberation, admin, { tenant: slug })).json;
    expect(view.leaderboard[0]).toMatchObject({ submittedJudgeCount: 0, awardRank: null });
    expect(view.peoplesChoice).toMatchObject({ savedWinnerId: null, totalVotes: 1 });
    await score();
    expect((await call(deliberation, admin, { tenant: slug })).json.leaderboard[0].submittedJudgeCount).toBe(1);
  });

  it("returns a team that never submitted to draft", async () => {
    const team = await app("withdrawn", { submittedAt: null });
    expect((await restore(team.id)).json.application.status).toBe("draft");
    expect((await setStatus(team.id, "finalist")).status).toBe(409);
  });

  it.each(["draft", "submitted", "under_review", "alternate", "finalist", "not_selected"] as const)(
    "is refused for a team that is %s",
    async (status) => {
      const team = await app(status, { pitchOrder: 1 });
      expect((await restore(team.id)).status).toBe(409);
      expect(await row(team.id)).toEqual(team);
    }
  );

  it("works once for two organizers, and the second cannot undo a new promotion", async () => {
    const team = await app("withdrawn");
    const both = await Promise.all([restore(team.id), restore(team.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await setStatus(team.id, "finalist");
    expect((await restore(team.id)).status).toBe(409);
    expect((await row(team.id)).status).toBe("finalist");
  });

  it("is only for organizers of that school", async () => {
    const team = await app("withdrawn");
    const other = await makeTenant(`${slug}other`);
    const theirs = await makeCycle(other.id);
    const stranger = await verifiedUser(`stranger${n}@school.edu`);
    await makeRole(theirs, stranger.email, "admin", { userId: stranger.id });
    const helper = await verifiedUser(`helper${n}@school.edu`);
    await makeRole(cycle, helper.email, "judge", { userId: helper.id });
    for (const u of [stranger, helper, lead]) expect((await restore(team.id, u)).status).toBe(403);
    const body = { action: "restore", applicationId: team.id };
    expect((await call(finalists, stranger, { tenant: other.slug }, { body })).status).toBe(404);
    expect((await row(team.id)).status).toBe("withdrawn");
  });

  it("control: other buttons and old screens are still refused for a withdrawn team", async () => {
    const team = await app("withdrawn");
    for (const status of ["finalist", "alternate", "not_selected", "under_review"]) {
      expect((await setStatus(team.id, status)).status).toBe(409);
    }
    expect((await act({ action: "promote_alternate", alternateApplicationId: team.id })).status).toBe(409);
    expect((await row(team.id)).status).toBe("withdrawn");
  });
});
