import fs from "fs";
import net from "net";
import path from "path";
import { PassThrough } from "stream";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { keyboard, TABLES, unusual } from "@/db/owner";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { deployed, files, linkTo, resetFakeBlob, settings, setStore, startFakeBlob, stopFakeBlob } from "./fake-blob";
import {
  actAs, authRequest, cookieFrom, db, eq, makeApp, makeCycle, makeRole, makeTenant, ownerPaths, s, signIn, testState, verifiedUser,
} from "./helpers";
import { DECIDED, everything, folder, line, numberOf, run as command, type Options, type Row } from "./owner-tool";

/*
 * The owner's commands for requests about personal data (RUNBOOK.md, section 10): what each
 * shows and changes, compared row by row in every table.
 */
const kept = (kind: string, address: string) =>
  fs.readFileSync(path.join(folder, `${kind}-${encodeURIComponent(address).replaceAll("'", "%27")}.json`), "utf8");
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));
beforeEach(() => fs.readdirSync(folder).forEach((f) => fs.rmSync(path.join(folder, f))));

/** A job, the address, and what else the job needs. The last two are typed at the questions, never in the command. */
function run([job, who, what]: string[], options: Options = {}) {
  const word = job === "delete" ? (["account", "keep-scores", "teams"].includes(what) ? what : "entry") : job === "decks" ? what : undefined;
  const more = job === "address" ? [what] : word === "entry" ? [numberOf(what)] : [];
  return command(word ? [job, word] : [job], { about: [who, ...more], ...options });
}

type All = Awaited<ReturnType<typeof everything>>;
/** What the tables must hold when the rows picked here are gone and all others are as before. */
const without = (all: All, gone: Partial<Record<string, (r: Row) => boolean>>): All =>
  Object.fromEntries(Object.entries(all).map(([t, rows]) => [t, rows.filter((r) => !gone[t]?.(r))]));

const ANN = "ann.o'neil+pitch@college.example";
let n = 0;
let ann: Awaited<ReturnType<typeof verifiedUser>>;
let anne: typeof ann;
let sam: typeof ann;
let judy: typeof ann;
let olga: typeof ann;
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let final: Awaited<ReturnType<typeof makeApp>>;
let draft: typeof final;
let others: typeof final;

const folders = ["a".repeat(24), "b".repeat(24)];
const deckName = (app: string, kind: string, i: number) => `${folders[i]}/dvc/2027/${app}-${kind}-up${i}.pdf`;

/** An applicant with a team and two decks, a screener, a judge, an organizer, an open invite, votes, and near-twin addresses. */
beforeEach(async () => {
  for (const t of ["tenants", "user", "verification", "communication_logs"]) await db.execute(sql.raw(`DELETE FROM "${t}"`));
  tenant = await makeTenant(`req${++n}`);
  cycle = await makeCycle(tenant.id, { phase: "final" });
  const old = await makeCycle(tenant.id, { year: 2026, isActive: false, phase: "completed", resultsPublished: true });
  ann = await verifiedUser(ANN);
  anne = await verifiedUser("ann.o'neil@college.example");
  sam = await verifiedUser("sam@college.example");
  judy = await verifiedUser("judy@college.example");
  olga = await verifiedUser("olga@college.example");
  await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, olga.id));
  await makeRole(cycle, olga.email, "admin", { userId: olga.id });
  await db.insert(s.tenantMemberships).values({ id: `tm${n}`, tenantId: tenant.id, userId: olga.id, role: "tenant_admin" });
  await makeRole(cycle, sam.email, "screener", { userId: sam.id, invitedBy: olga.id });
  await makeRole(old, judy.email, "judge", { userId: judy.id, invitedBy: olga.id });
  await makeRole(cycle, judy.email, "judge", { userId: judy.id, invitedBy: olga.id });
  await makeRole(cycle, "ivy@college.example", "judge", { invitedBy: olga.id });
  await makeRole(cycle, ANN, "screener", { invitedBy: olga.id });

  final = await makeApp(cycle, ann.id, {
    businessName: "Ann's Cart", status: "finalist", awardRank: "1st",
    initialDeckUrl: `/api/uploads/${deckName(`app_${n}final000`, "initial", 0)}`, initialDeckFilename: "first.pdf",
    finalDeckUrl: `/api/uploads/${deckName(`app_${n}final000`, "final", 0)}`, id: `app_${n}final000`,
  });
  draft = await makeApp(old, ann.id, { businessName: "Ann's Draft" });
  others = await makeApp(cycle, anne.id, { businessName: "Anne's Van", status: "finalist" });
  await db.update(s.applicationMembers).set({ email: ANN, fullName: "Ann" }).where(eq(s.applicationMembers.applicationId, final.id));
  await db.insert(s.applicationMembers).values([
    { id: `m1${n}`, applicationId: final.id, fullName: "Tim Mate", email: "tim@college.example" },
    { id: `m2${n}`, applicationId: others.id, fullName: "Ann Listed", email: ANN },
    { id: `m3${n}`, applicationId: others.id, fullName: "Tim Mate", email: "tim@college.example" },
    { id: `m4${n}`, applicationId: others.id, fullName: "No Address", email: "" },
  ]);
  const common = { tenantId: tenant.id, cycleId: cycle.id };
  for (const app of [final, others]) {
    await db.insert(s.screeningAssignments).values({ id: `sa${app.id}`, ...common, applicationId: app.id, screenerUserId: sam.id });
    await db.insert(s.screeningScores).values({
      id: `ss${app.id}`, assignmentId: `sa${app.id}`, scores: { a: 4 }, totalScore: 77, notes: "PRIVATE NOTE", applicantFeedback: "Nice idea", isDraft: false, submittedAt: new Date(),
    });
    await db.insert(s.judgeScores).values({
      id: `js${app.id}`, ...common, applicationId: app.id, judgeUserId: judy.id, scores: { a: 5 }, totalScore: 88, notes: "PRIVATE NOTE", isDraft: false, submittedAt: new Date(),
    });
    await db.insert(s.audienceVotes).values({ id: `v${app.id}`, ...common, applicationId: app.id, voterTokenHash: `voter${app.id}` });
  }
  await db.insert(s.judgeRecusals).values({ id: `jr${n}`, tenantId: tenant.id, cycleId: old.id, applicationId: draft.id, judgeUserId: judy.id, reason: "Her cousin's team" });
  const log = { tenantId: tenant.id, channel: "email", provider: "resend", status: "sent" } as const;
  await db.insert(s.communicationLogs).values([ANN, anne.email, sam.email, judy.email, "tim@college.example", "ivy@college.example"].map((recipient, i) => ({
    id: `log${i}`, ...log, recipient, subject: `For ${i}`, body: `Open https://www.4cdpitch.com/x?token=SECRET now`,
  })));
  for (const who of [ann, sam]) {
    await db.insert(s.phoneVerifications).values({ id: `otp${who.id}`, userId: who.id, phoneNumber: "+19255550123", codeHash: "x", expiresAt: new Date() });
  }
  await db.insert(s.deckUploads).values({ id: `du${n}`, applicationId: draft.id, kind: "initial", userId: ann.id, filename: "x.pdf", expiresAt: new Date() });
  // Links that are still open: a password reset and a sign-in link for each of the two near-twins.
  for (const who of [ann, anne]) {
    await authRequest("/request-password-reset", { body: { email: who.email, redirectTo: "/reset-password" } });
    await authRequest("/sign-in/magic-link", { body: { email: who.email, callbackURL: "/" } });
  }
  // Only the rows each test adds or names should be in the log.
  await db.execute(sql.raw(`DELETE FROM communication_logs WHERE id NOT LIKE 'log%'`));
});

const isAnns = { application_id: (r: Row) => [final.id, draft.id].includes(r.application_id as string) };
const openLink = (id: string, email: string) => (r: Row) => r.value === id || String(r.value).includes(`"${email}"`);
const goneWithEntries: Parameters<typeof without>[1] = {
  applications: (r) => r.lead_user_id === ann.id,
  application_members: isAnns.application_id,
  deck_uploads: isAnns.application_id,
  screening_assignments: isAnns.application_id,
  screening_scores: (r) => r.assignment_id === `sa${final.id}`,
  judge_scores: isAnns.application_id,
  judge_recusals: isAnns.application_id,
  audience_votes: isAnns.application_id,
};
const goneWithAccount = (who: { id: string; email: string }): Parameters<typeof without>[1] => ({
  user: (r) => r.id === who.id,
  account: (r) => r.user_id === who.id,
  session: (r) => r.user_id === who.id,
  verification: openLink(who.id, who.email),
  phone_verifications: (r) => r.user_id === who.id,
  tenant_memberships: (r) => r.user_id === who.id,
  cycle_roles: (r) => r.user_id === who.id || (r.user_id === null && r.invited_email === who.email),
  communication_logs: (r) => r.recipient === who.email,
});

/** Runs a command three ways: with a wrong answer, with a closed window, and with the right answer. */
async function change(args: string[], answer: string) {
  const before = await everything();
  for (const wrong of ["", "yes", `${answer}x`, null]) {
    const refused = await run(args, { answer: wrong });
    expect(refused.out).toMatch(/That is not the answer\. Nothing was changed\.$/);
  }
  expect(await everything()).toEqual(before);
  const done = await run(args, { answer: ` ${answer.toUpperCase()} ` });
  expect(done.out).toContain("Done and saved.");
  expect(done.code).toBe(0);
  return { before, out: done.out, asked: done.asked[0], after: await everything() };
}
async function refused(args: string[], why: string | RegExp, answer = "") {
  const before = await everything();
  const { out, asked } = await run(args, { answer });
  expect(out).toMatch(why);
  expect(out).toMatch(/Nothing was changed\./);
  expect(asked).toEqual([]);
  expect(await everything()).toEqual(before);
}

describe("the look", () => {
  it("shows a person, however the address is typed, and changes nothing", async () => {
    const before = await everything();
    const { code, out } = await run(["look", `  ANN.O'Neil+Pitch@College.example `]);
    expect(code).toBe(0);
    expect(out).toContain(`Database on THIS COMPUTER: req${n}. Active year 2027. 5 accounts`);
    expect(out).toContain(`Address: ${ANN}\nAccount: Test Person · confirmed · phone +19255550123 · since `);
    expect(out).toContain(`${final.id} · 2027 req${n} · Ann's Cart · finalist · phase final · results not out · 1st · 2 in the team`);
    expect(out).toContain(`2027 req${n} · screener · invite still open · ${ANN}`);
    expect(out).toContain("Ann Listed");
    expect(out).toContain("  2 entries\n  3 lines in team lists\n");
    expect(await everything()).toEqual(before);
    expect(testState.outbox.filter((m) => m.to === ANN).length).toBeGreaterThan(0);
  });

  it("shows the scores by year, the last super-admin, and a school admin who is not on the roster", async () => {
    expect((await run(["look", judy.email])).out).toContain(`Scores they gave:\n  2027 req${n} · 0 in screening · 2 in the final · phase final · results not out`);
    await db.delete(s.cycleRoles).where(eq(s.cycleRoles.userId, olga.id));
    expect((await run(["look", olga.email])).out).toContain(`  SUPER-ADMIN, one of 1\n  ADMIN of req${n}\n  2 invites they sent are still open`);
  });

  it("does not pass on control characters from a name", async () => {
    await db.update(s.user).set({ name: "A\u001b[2J\nB\u202e" }).where(eq(s.user.id, ann.id));
    expect((await run(["look", ANN])).out).toContain("Account: A?[2J?B? ·");
  });
});

it.each(["", "   ", "nobody@college.example", "%", "ann", "x' OR 'a'='a", "no account", "a b@c.example", "x'OR'1'='1@b.co"])("the wrong address %j changes nothing", async (typed) => {
  const before = await everything();
  for (const what of ["account", "keep-scores", "teams", final.id]) {
    const { out } = await run(["delete", typed, what], { answer: typed });
    expect(out).toContain("Nothing was changed.");
  }
  expect((await run(["address", typed, "new@college.example"], { answer: "new@college.example" })).out).toContain("Nothing was changed.");
  expect(await everything()).toEqual(before);
});

const SECTION = /## How long we keep it\n[^]*?(?=\n## )/;
it.each([
  ["the page as it is, or with its mark back", async () => (await import("@/content/privacy")).PRIVACY.replace(SECTION, (part) => (part.includes("[") ? part : `${part}\n[Q11: x]\n`))],
  ["another mark", () => DECIDED.replace("a decided time", "TBD")],
  ["a mark in other words", () => DECIDED.replace("a decided time", "<period>")],
  ["no text", () => DECIDED.replace("We keep it for a decided time.\n\n", "")],
  ["no such part", () => DECIDED.replace("## How long we keep it\n\n", "")],
  ["another heading", () => DECIDED.replace("How long we keep it", "Periods")],
  ["the part twice", () => `${DECIDED}\n\n## How long we keep it\n\nTwo years.`],
  ["no page", () => ""],
])("nothing is deleted for a person while the privacy page has no period: %s", async (_, page) => {
  const before = await everything();
  const privacy = await page();
  for (const args of [["delete", ANN, "account"], ["delete", ANN, "keep-scores"], ["delete", ANN, "teams"], ["delete", ANN, final.id], ["decks", ANN, "delete"]]) {
    const { code, out, asked } = await run(args, { answer: ANN, privacy });
    expect([code, asked]).toEqual([1, []]);
    expect(out).toContain('its part "How long we keep it" has an open mark or is missing');
  }
  expect(await everything()).toEqual(before);
});
it("a deletion needs only that part of the privacy page, not the rest", async () => {
  const { PRIVACY } = await import("@/content/privacy");
  const privacy = PRIVACY.replace(SECTION, "## How long we keep it\n\nTwo years.\n");
  expect((await run(["delete", ANN, "account"], { answer: ANN, privacy })).out).toContain("Done and saved.");
});

describe("a new address", () => {
  const NEW = "ann.new+1@other.example";
  beforeEach(async () => {
    // The open invite to the old address must be gone first.
    await refused(["address", ANN, NEW], "An invite to the old address is still open", NEW);
    await db.delete(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, ANN));
    await makeRole(cycle, ANN, "judge", { userId: ann.id });
  });

  it("moves the account, its roles and its own team list, and nobody else's rows", async () => {
    const { before, after, out, asked } = await change(["address", ANN.toUpperCase(), "Ann.New+1@Other.example"], NEW);
    expect(asked).toContain("type the NEW address");
    expect(out).toContain(`NEW ADDRESS: ${NEW}`);
    const user = after.user.find((r) => r.id === ann.id)!;
    const gone = without(before, { account: goneWithAccount(ann).account, session: goneWithAccount(ann).session, verification: goneWithAccount(ann).verification });
    const moved = (r: Row, column: string, mine: boolean) => (mine ? { ...r, [column]: NEW } : r);
    expect(after).toEqual({
      ...gone,
      user: gone.user.map((r) => (r.id === ann.id ? { ...r, email: NEW, email_verified: false, updated_at: user.updated_at } : r)),
      cycle_roles: gone.cycle_roles.map((r) => moved(r, "invited_email", r.user_id === ann.id)),
      application_members: gone.application_members.map((r) => moved(r, "email", r.application_id === final.id && r.email === ANN)),
    });
    // A second run finds no account under the old address.
    await refused(["address", ANN, NEW], "This address has no account", NEW);
  });

  it("opens nothing until the new address is confirmed, and nothing for the old one", async () => {
    const waiting = await makeRole(cycle, NEW, "admin", { invitedBy: olga.id });
    // To confirm the address, to set a password, to sign in.
    const oldLinks = testState.outbox.filter((m) => m.to === ANN).map((m) => m.text.match(/https?:\/\/\S+/)![0]);
    expect(oldLinks.length).toBeGreaterThanOrEqual(3);
    const reset = await ownerPaths["password reset"](ANN);
    const { out } = await run(["address", ANN, NEW], { answer: NEW });
    expect(out).toContain(`this account also gets: admin 2027 req${n}, invited by olga@college.example`);

    actAs(ann);
    expect(await getCurrentUser()).toBeNull();
    expect((await signIn(ANN)).status).toBe(401);
    expect((await signIn(NEW)).status).toBe(401);
    for (const link of oldLinks) expect(cookieFrom(await authRequest(link))).toBe("");
    expect((await reset()).status).toBe(400);
    expect((await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.id, waiting.id)))[0].userId).toBeNull();
    expect((await db.select().from(s.user).where(eq(s.user.id, ann.id)))[0].emailVerified).toBe(false);

    // The person sets a password with "Forgot password?" on the new address.
    expect((await (await ownerPaths["password reset"](NEW))()).status).toBe(200);
    const again = await signIn(NEW, "the-owner-chose-this");
    actAs(again);
    const me = (await getCurrentUser())!;
    expect(me).toMatchObject({ id: ann.id, email: NEW, emailVerified: true });
    expect((await db.select().from(s.user).where(eq(s.user.id, ann.id)))[0].phoneNumber).toBeNull();
    expect(await getTenantUserRoles(me, tenant.id, cycle.id)).toMatchObject({ isJudge: true });
  });

  it.each([
    ["ann.o'neil@college.example", "already has an account"], ["OLGA@college.example", "already has an account"],
    [ANN.toUpperCase(), "is the old one"], [" ", "There was no answer"], ["not an address", "not an email address"], ["a b@c.example", "not an email address"],
  ])("is refused when it is %j", (typed, why) => refused(["address", ANN, typed], why, typed));

  it("is refused when it is already invited for the same role", async () => {
    await makeRole(cycle, NEW, "judge", { invitedBy: olga.id });
    await refused(["address", ANN, NEW], "already invited for the same role", NEW);
  });
});

describe("a copy", () => {
  const make = async (who: string) => {
    const { out, code } = await run(["copy", who]);
    expect(code, out).toBe(0);
    return { text: kept("copy", who), json: JSON.parse(kept("copy", who)) };
  };

  it("holds what the page lists for an applicant, without secrets or what others wrote", async () => {
    await db.update(s.applications).set({ pitchOrder: 3 }).where(eq(s.applications.id, final.id));
    const unfinished = await verifiedUser("una@college.example");
    await db.insert(s.screeningAssignments).values({ id: "sadraft", tenantId: tenant.id, cycleId: cycle.id, applicationId: final.id, screenerUserId: unfinished.id });
    await db.insert(s.screeningScores).values({ id: "ssdraft", assignmentId: "sadraft", scores: {}, totalScore: 1, applicantFeedback: "UNFINISHED", isDraft: true });
    const before = await everything();
    const { text, json } = await make(ANN);
    expect(await everything()).toEqual(before);
    expect(json.account).toMatchObject([{ email: ANN, confirmed: true, phone: "+19255550123", super_admin: false, admin_of: null }]);
    expect(json.sign_ins).toHaveLength(1);
    expect(Object.keys(json.sign_ins[0]).sort()).toEqual(["browser", "ends", "ip", "renewed", "started"]);
    expect(json.applications.map((a: Row) => a.business_name)).toEqual(["Ann's Draft", "Ann's Cart"]);
    // The place is only a draft of the organizers until results are out.
    expect(json.applications[1]).toMatchObject({ competition: `req${n}`, pitch_order: 3, place: null, peoples_choice: null, first_deck: "first.pdf", feedback: ["Nice idea"] });
    expect(json.applications[1].team).toEqual([
      { name: "Ann", email: ANN, college: "" }, { name: "Tim Mate", email: "tim@college.example", college: "" },
    ]);
    expect(json.listed_in_other_teams).toMatchObject([{ year: 2027, name: "Ann Listed", email: ANN }]);
    expect(json.roles_and_invites).toMatchObject([{ role: "screener", accepted: null }]);
    expect(json.emails).toMatchObject([{ subject: "For 0", text: "Open [link removed] now", status: "sent" }]);
    for (const row of [...before.session, ...before.verification, ...before.account, ...before.cycle_roles]) {
      for (const secret of [row.token, row.identifier, row.password, row.invite_token]) if (secret) expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/SECRET|PRIVATE NOTE|UNFINISHED|: (77|88)\b|sam@|judy@|olga@|Anne|cousin/);
    const mode = (f: string) => fs.statSync(f).mode & 0o777;
    expect([mode(folder), ...fs.readdirSync(folder).map((f) => mode(path.join(folder, f)))]).toEqual([0o700, 0o600]);
  });

  it("holds the results once they are out, and no feedback before mentoring", async () => {
    await db.update(s.cycles).set({ resultsPublished: true, phase: "completed" }).where(eq(s.cycles.id, cycle.id));
    expect((await make(ANN)).json.applications[1].place).toBe("1st");
    await db.update(s.cycles).set({ resultsPublished: false, phase: "screening" }).where(eq(s.cycles.id, cycle.id));
    expect((await make(ANN)).json.applications[1]).toMatchObject({ place: null, feedback: null });
  });

  it("holds a judge's own scores and later changes, without the teams, notes and reasons", async () => {
    await db.update(s.judgeScores).set({ draft: { scores: { a: 1 }, totalScore: 20, notes: "PRIVATE NOTE" } }).where(eq(s.judgeScores.id, `js${final.id}`));
    const { text, json } = await make(judy.email);
    expect(json.scores_given).toHaveLength(2);
    expect(json.scores_given[0]).toMatchObject({ year: 2027, round: "final", total: 88 });
    expect(json.scores_given.map((x: Row) => x.later_change).filter(Boolean)).toEqual([{ scores: { a: 1 }, totalScore: 20 }]);
    expect(json.stepped_back).toEqual([{ year: 2026, round: "final", times: 1 }]);
    expect(json.applications).toBeNull();
    expect(text).not.toMatch(/Ann|Cart|Van|PRIVATE NOTE|cousin|olga|app_/);
  });

  it("holds only their own line for a team member without an account", async () => {
    const { text, json } = await make("tim@college.example");
    expect(json).toMatchObject({ account: null, applications: null, sign_ins: null });
    expect(json.listed_in_other_teams).toHaveLength(2);
    expect(json.emails).toHaveLength(1);
    expect(text).not.toMatch(/Ann|Cart|Van/);
  });
});

describe("deletion", () => {
  it("removes an applicant and everything of theirs, and nobody else's", async () => {
    const { before, after, out } = await change(["delete", ANN, "account"], ANN);
    expect(out).toContain("Will be DELETED:\n  1 account\n  1 password\n  1 sign-ins\n  2 open links\n  1 records of phone codes\n  1 roles and invites\n  2 entries\n  3 lines in team lists");
    expect(out).toContain("Decks: 2 attached.");
    expect(after).toEqual(without(before, { ...goneWithEntries, ...goneWithAccount(ann) }));
    const { address, entries } = JSON.parse(kept("decks", ANN));
    expect(address).toBe(ANN);
    // The list is sorted by id, and the draft's is random.
    expect(Object.fromEntries(entries.map((e: Row) => [e.id, e.links]))).toEqual({ [final.id]: [final.initialDeckUrl, final.finalDeckUrl], [draft.id]: [] });
    expect(entries).toHaveLength(2);
    // A second run finds nothing.
    expect((await run(["delete", ANN, "account"], { answer: ANN })).out).toMatch(/There is nothing to change\. Nothing was changed\.$/);
    expect(await everything()).toEqual(after);
    // Someone who signs up with the address again gets no role from before.
    actAs(await verifiedUser(ANN));
    expect(await getTenantUserRoles((await getCurrentUser())!, tenant.id, cycle.id)).toMatchObject({ isScreener: false });
  });

  it("removes a judge's scores with the account", async () => {
    const { before, after } = await change(["delete", judy.email, "account"], judy.email);
    const mine = (r: Row) => r.judge_user_id === judy.id;
    expect(after).toEqual(without(before, { ...goneWithAccount(judy), judge_scores: mine, judge_recusals: mine }));
  });

  it("never removes the last super-admin, and leaves the roles of people an organizer invited", async () => {
    for (const what of ["account", "keep-scores"]) await refused(["delete", olga.email, what], "the last super-admin", olga.email);
    await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, sam.id));
    const { before, after } = await change(["delete", olga.email, "account"], olga.email);
    const left = without(before, goneWithAccount(olga));
    expect(after).toEqual({ ...left, cycle_roles: left.cycle_roles.map((r) => ({ ...r, invited_by: null })) });
  });

  it.each([["screener", () => sam], ["judge", () => judy], ["organizer", () => olga]] as const)("can keep the scores of a %s without the person", async (_, pick) => {
    const who = pick();
    await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, anne.id));
    await db.update(s.screeningAssignments).set({ recusalReason: "Knows them" }).where(eq(s.screeningAssignments.id, `sa${others.id}`));
    const { before, after, out } = await change(["delete", who.email, "keep-scores"], who.email);
    const own = { user: [], judge_scores: [], judge_recusals: [], screening_assignments: [] };
    expect({ ...after, ...own }).toEqual({ ...without(before, goneWithAccount(who)), ...own });
    const label = "Former screener or judge";
    const judged = (r: Row) => r.judge_user_id === who.id;
    expect(after.judge_scores).toEqual(before.judge_scores.map((r) => (judged(r) ? { ...r, judge_name: label } : r)));
    expect(after.judge_recusals).toEqual(before.judge_recusals.map((r) => (judged(r) ? { ...r, reason: "Reason deleted" } : r)));
    expect(after.screening_assignments).toEqual(before.screening_assignments.map((r) =>
      r.screener_user_id === who.id && r.recusal_reason ? { ...r, recusal_reason: "Reason deleted" } : r));
    expect(after.user.filter((r) => r.id !== who.id)).toEqual(before.user.filter((r) => r.id !== who.id));
    const address = `removed-${who.id.toLowerCase()}@removed.invalid`;
    expect(after.user.find((r) => r.id === who.id)).toMatchObject({ name: label, email: address, email_verified: false, is_super_admin: false, phone_number: null });
    expect(JSON.stringify(after)).not.toContain(who.email);
    expect((await signIn(who.email)).status).toBe(401);
    // What is left can be looked up again.
    expect(out).toContain(address);
    expect((await run(["look", address])).out).toContain(`Account: ${label}`);
  });

  it("keeps the scores of a screener who also has an entry, but not the entry", async () => {
    const theirs = await makeApp(cycle, sam.id);
    const { before, after } = await change(["delete", sam.email, "keep-scores"], sam.email);
    expect(after.applications).toEqual(before.applications.filter((r) => r.id !== theirs.id));
    expect(after.screening_scores).toEqual(before.screening_scores);
  });

  it("removes only the entry that is named, and only if it is theirs", async () => {
    await refused(["delete", ANN, others.id], "not one of the numbers", ANN);
    for (const wrong of [final.id, "0", "3", "-1", "1.5", "01", "1.0", "1e0", "0x1", "+1", "1\n2", "", null]) {
      const { out, asked } = await command(["delete", "entry"], { about: [ANN, wrong], answer: ANN });
      expect(out).toMatch(/Nothing was changed\./);
      expect(asked).toEqual([]);
    }
    const { before, after, out } = await change(["delete", ANN, final.id], ANN);
    expect(out).toContain(`ONLY THE ENTRY ${final.id}`);
    const gone = (r: Row) => r.application_id === final.id;
    expect(after).toEqual(without(before, {
      applications: (r) => r.id === final.id, application_members: gone, screening_assignments: gone,
      screening_scores: goneWithEntries.screening_scores, judge_scores: gone, audience_votes: gone,
    }));
    expect(JSON.parse(kept("decks", ANN)).entries.map((e: Row) => e.id)).toEqual([final.id]);
    // The list grows with the next entry and keeps the first.
    await run(["delete", ANN, draft.id], { answer: ANN });
    expect(JSON.parse(kept("decks", ANN)).entries.map((e: Row) => e.id)).toEqual([final.id, draft.id]);
  });

  it("takes a team member without an account out of every team, then the rest under the address", async () => {
    const tim = "tim@college.example";
    const { before, after } = await change(["delete", tim, "teams"], tim);
    const listed = without(before, { application_members: (r) => r.email === tim && r.application_id !== null });
    expect(after).toEqual(listed);
    const rest = await change(["delete", tim, "account"], tim);
    expect(rest.after).toEqual(without(listed, { communication_logs: (r) => r.recipient === tim }));
  });

  it("does not take an applicant out of their own team", async () => {
    await db.insert(s.applicationMembers).values({ id: `m5${n}`, applicationId: final.id, fullName: "Ann Twice", email: ANN });
    const { before, after } = await change(["delete", ANN, "teams"], ANN);
    expect(after).toEqual(without(before, { application_members: (r) => r.full_name === "Ann Listed" }));
  });

  it("removes an invite nobody accepted", async () => {
    const ivy = "ivy@college.example";
    const { before, after } = await change(["delete", ivy, "account"], ivy);
    expect(after).toEqual(without(before, { cycle_roles: (r) => r.invited_email === ivy, communication_logs: (r) => r.recipient === ivy }));
  });
});

describe("a change by someone else, or a lost connection", () => {
  const go = (options: Parameters<typeof run>[1] = {}) => run(["delete", ANN, "account"], { answer: ANN, ...options });
  let wire: Awaited<ReturnType<typeof line>>;
  beforeEach(async () => void (wire = await line()));
  afterEach(() => wire.close());

  it.each([
    ["one more vote", () => db.insert(s.audienceVotes).values({ id: "v2", tenantId: tenant.id, cycleId: cycle.id, applicationId: final.id, voterTokenHash: "other" })],
    ["one vote in the place of another", () => db.update(s.audienceVotes).set({ id: "v2" }).where(eq(s.audienceVotes.applicationId, final.id))],
    ["a score with another total", () => db.update(s.judgeScores).set({ totalScore: 1 }).where(eq(s.judgeScores.applicationId, final.id))],
    ["results that came out", () => db.update(s.cycles).set({ resultsPublished: true }).where(eq(s.cycles.id, cycle.id))],
    ["a new deck", () => db.update(s.applications).set({ finalDeckUrl: "/api/uploads/x/y.pdf" }).where(eq(s.applications.id, final.id))],
  ])("stops at %s since it was shown", async (_, during) => {
    let between: unknown;
    const { code, out } = await go({ during: async () => { await during(); between = await everything(); } });
    expect(code).toBe(1);
    expect(out).toMatch(/Something changed since it was shown to you\. Nothing was changed\. Run the command again/);
    expect(await everything()).toEqual(between);
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("holds no connection while it waits for the answer", async () => {
    let open = -1;
    await go({ url: wire.url, answer: "no", during: async () => { await new Promise((r) => setTimeout(r, 50)); open = wire.open.size; } });
    expect(open).toBe(0);
  });

  it("gives up when someone is saving, and can be run again", async () => {
    const before = await everything();
    let finish = () => {};
    const saving = new Promise<void>((r) => (finish = r));
    let other: Promise<unknown> | undefined;
    const { out } = await go({
      during: () => new Promise<void>((started) => {
        other = db.transaction(async (tx) => {
          await tx.update(s.user).set({ city: "x" }).where(eq(s.user.id, anne.id));
          started();
          await saving;
          tx.rollback();
        }).catch(() => {});
      }),
    });
    expect(out).toMatch(/Someone was saving at that moment\. Nothing was changed\. Run the command again\.$/);
    finish();
    await other;
    expect(await everything()).toEqual(before);
    expect((await go()).out).toContain("Done and saved.");
  });

  it("lets nobody write between the last look and the end, but lets them read", async () => {
    Object.assign(wire.cut, { how: "hold" });
    const deletion = go({ url: wire.url, during: () => void (wire.cut.at = /DELETE FROM verification/) });
    while (!wire.cut.happened) await new Promise((r) => setTimeout(r, 10));
    let voted = false;
    const vote = db.insert(s.audienceVotes)
      .values({ id: "late", tenantId: tenant.id, cycleId: cycle.id, applicationId: others.id, voterTokenHash: "late" }).then(() => (voted = true));
    expect(await db.select().from(s.user).where(eq(s.user.id, ann.id))).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(voted).toBe(false);
    wire.cut.release();
    expect((await deletion).out).toContain("Done and saved.");
    await vote;
    expect(voted).toBe(true);
  });

  it.each([/LOCK TABLE/, /DELETE FROM communication_logs/, /DELETE FROM "user"/])("changes nothing when the line breaks at %s", async (at) => {
    const before = await everything();
    for (const how of ["before", "after"] as const) {
      Object.assign(wire.cut, { how, happened: false });
      const { code, out } = await go({ url: wire.url, during: () => void (wire.cut.at = at) });
      expect(wire.cut.happened).toBe(true);
      expect(code).toBe(1);
      expect(out).toMatch(/the connection was lost.*\. Nothing was changed\. You can run the command again\.$/);
      await expect.poll(everything).toEqual(before);
    }
    expect((await go()).out).toContain("Done and saved.");
  });

  it("says that the result is unknown when the line breaks at COMMIT, and a second run does no harm", async () => {
    const before = await everything();
    for (const how of ["before", "after"] as const) {
      Object.assign(wire.cut, { how, happened: false });
      const { code, out } = await go({ url: wire.url, during: () => void (wire.cut.at = /COMMIT\0/) });
      expect(code).toBe(1);
      expect(out).toMatch(/RESULT UNKNOWN: the connection was lost while saving.*Either all of it was changed or nothing\.\nTo find out: run "look" with the same address/);
      expect(out).not.toMatch(/Nothing was changed|Done/);
      if (how === "before") await expect.poll(everything).toEqual(before);
    }
    const after = without(before, { ...goneWithEntries, ...goneWithAccount(ann) });
    await expect.poll(everything).toEqual(after);
    expect((await go()).out).toMatch(/There is nothing to change\./);
    expect(await everything()).toEqual(after);
  });

  it("takes everything back when the database would do more than was shown", async () => {
    await db.execute(sql.raw(`CREATE FUNCTION more() RETURNS trigger AS $$ BEGIN UPDATE cycles SET venue = 'x'; RETURN OLD; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER more AFTER DELETE ON "user" FOR EACH ROW EXECUTE FUNCTION more()`));
    try {
      const before = await everything();
      const { code, out } = await go();
      expect([code, out.split("\n").pop()]).toEqual([1, "The change would not do exactly what was shown. Nothing was changed. Ask the developer."]);
      expect(await everything()).toEqual(before);
    } finally {
      await db.execute(sql.raw(`DROP FUNCTION more CASCADE`));
    }
  });

  it("changes nothing when the list of decks can't be saved, or belongs to someone else", async () => {
    const before = await everything();
    const file = path.join(folder, `decks-${encodeURIComponent(ANN).replaceAll("'", "%27")}.json`);
    fs.writeFileSync(file, JSON.stringify({ address: anne.email, entries: [] }));
    expect((await go()).out).toContain(`is not a list of decks for ${ANN}. Nothing was changed.`);
    fs.rmSync(file);
    fs.mkdirSync(`${file}.new`);
    expect((await go()).out).toContain("The file can't be saved");
    fs.rmdirSync(`${file}.new`);
    expect(await everything()).toEqual(before);
  });
});

describe("the runbook", () => {
  const text = fs.readFileSync("RUNBOOK.md", "utf8");

  it("gives every command, each with the database of its window, and nothing of a stranger's in it", async () => {
    const commands = [...text.matchAll(/^ *(.*)pnpm db:owner(.*)$/gm)].filter(([l]) => !l.startsWith("`")).map(([, before, job]) => {
      expect(before).toMatch(/^DATABASE_URL="\$\{DB:\?\}" (BLOB_READ_WRITE_TOKEN="\$\{STORE:\?\}" )?$/);
      return `pnpm db:owner${job}`;
    });
    const { out } = await command([]);
    expect(commands.sort()).toEqual(out.split("These are the commands:\n")[1].split("\n").sort());
  });

  it("has nobody change data by hand, and is linked from sections 5 and 7", () => {
    for (const [, block] of text.matchAll(/```sql\n([\s\S]*?)```/g)) expect(block).not.toMatch(/\b(BEGIN|UPDATE|DELETE|INSERT)\b/);
    for (const title of ["5", "7"]) {
      expect(text.split(`\n## ${title}. `)[1].split("\n## ")[0]).toContain("(#10-requests-about-personal-data)");
    }
  });
});

describe("the database", () => {
  it("is never named by address, user or password", async () => {
    const secret = /hush|s3cret|127\.0|5432|pitch4cd/;
    for (const url of ["postgresql://hush:s3cret@127.0.0.1:1/hush", "hush s3cret", "postgresql://hush:s3cret@[bad/x", ""]) {
      const { code, out } = await run(["look", ANN], { url });
      expect(code).toBe(1);
      expect(out).toMatch(/can't be reached|No database/);
      expect(out).not.toMatch(secret);
    }
    const wrong = new URL(process.env.DATABASE_URL!);
    wrong.pathname = "/hush";
    wrong.username = "hush";
    expect((await run(["look", ANN], { url: String(wrong) })).out).not.toMatch(secret);
  });

  it("is shown by the first part of its host and its own name, the same for both addresses, and by nothing else", async () => {
    const reach = net.Socket.prototype.connect;
    const hosts: unknown[] = [];
    // The name leads to the test database instead.
    const spy = vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (this: net.Socket, ...args: unknown[]) {
      hosts.push(args[1]);
      return Reflect.apply(reach, this, [args[0], "127.0.0.1", ...args.slice(2)]);
    } as typeof reach);
    try {
      for (const name of ["ep-cool-name-a1b2", "ep-cool-name-a1b2-pooler"]) {
        const url = new URL(process.env.DATABASE_URL!);
        const own = url.pathname.slice(1);
        url.password = "s3cret";
        url.hostname = `${name}.c-2.us-west-2.aws.neon.tech`;
        url.searchParams.set("sslmode", "disable");
        const { out } = await run(["look", ANN], { url: String(url) });
        expect(hosts.pop()).toBe(url.hostname);
        expect(out).toMatch(new RegExp(`^Database ep-cool-name-a1b2/${own} on the internet: req${n}\\. Active year 2027\\.`));
        expect(out).not.toMatch(/pooler|aws|neon|s3cret|5432|sslmode/);
        expect(out.split("\n")[0]).not.toContain(url.username);
        expect(out).not.toContain(url.port);
        // Where it really connects counts, not what the address says first.
        url.hostname = "localhost";
        url.searchParams.set("host", `${name}.example`);
        expect((await run(["look", ANN], { url: String(url) })).out).toMatch(new RegExp(`^Database ep-cool-name-a1b2/${own} on the internet:`));
        // Without a database in the address, pg would answer with the user's name.
        vi.stubEnv("PGDATABASE", own);
        url.pathname = "";
        expect((await run(["look", ANN], { url: String(url) })).out).toMatch(/^Database ep-cool-name-a1b2\/\(no name\) on the internet:/);
        vi.unstubAllEnvs();
      }
    } finally {
      vi.unstubAllEnvs();
      spy.mockRestore();
    }
  });

  it("has no table that the tool does not know, so that a deletion can't take rows nobody was shown", async () => {
    const all = await db.execute<{ name: string }>(sql`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`);
    // Has no rows of a person, and no key from or to another table.
    const apart = ["school_options"];
    // A new table belongs in TABLES in src/db/owner.ts, and in what "look", "copy" and "delete" read.
    expect(all.rows.map((r) => r.name).sort()).toEqual([...Object.keys(TABLES), ...apart].sort());
    const keys = await db.execute(sql`SELECT conname FROM pg_constraint WHERE contype = 'f' AND 'school_options'::regclass IN (conrelid, confrelid)`);
    expect(keys.rows).toEqual([]);
  });

  it("is not reachable for the site: nothing but the command loads the tool", () => {
    const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory() ? sources(path.join(dir, f.name)) : [path.join(dir, f.name)]);
    const users = [...sources("src"), "next.config.ts"].filter((f) => !f.startsWith("src/test") && /["'][^"']*\/owner["']/.test(fs.readFileSync(f, "utf8")));
    expect(users).toEqual(["src/db/owner-cli.ts"]);
  });

  it("is left alone by a command that does not exist", async () => {
    for (const args of [[], ["delete"], ["drop"], ["leftovers", "toString"], ["decks", "remove"], ["delete", "account", "x"]]) {
      const { out, questions } = await command(args, { about: [ANN], answer: ANN });
      expect(out).toMatch(/^This is not one of the commands\. Nothing was changed\./);
      expect(questions).toEqual([]);
    }
  });

  it("is not even opened when an address is in the command, and the address is not repeated", async () => {
    const wire = await line();
    for (const args of [["look", ANN], [ANN], ["delete", ANN, "account"], ["delete", "account", ANN], ["address", ANN, "new@college.example"], ["recusals", "jr_1"]]) {
      const { code, out, questions } = await command(args, { about: [ANN], answer: ANN, url: wire.url });
      expect([code, questions, wire.opened()]).toEqual([1, [], 0]);
      expect(out).toContain("An address doesn't go into the command: the command asks for it.");
      expect(out).not.toMatch(/ann|new@|jr_1/i);
    }
    await wire.close();
  });

  it("is asked before the first question, so that nothing waits for a command that can't work", async () => {
    for (const job of [["look"], ["copy"], ["address"], ["delete", "account"], ["decks"]]) {
      expect((await command(job, { about: [ANN], url: "" })).questions).toEqual([]);
    }
  });
});

describe("the questions", () => {
  it.each([["", "no answer"], [" \n", "no answer"], [null, "no answer"], [`${ANN}\nrm x`, "more than one line"], [`x\r${ANN}`, "more than one line"], ["ann", "not an email address"]])(
    "take %j as no address", async (typed, why) => {
      const before = await everything();
      for (const about of [[typed], [ANN, typed]]) {
        const { code, out, asked, questions } = await command(["address"], { about, answer: "x" });
        expect([code, asked, questions.length]).toEqual([1, [], about.length]);
        expect(out).toContain(why);
        expect(out).toMatch(/Nothing was changed\./);
      }
      expect(await everything()).toEqual(before);
    });

  it("take an address with a line break at the end, and no confirmation with several lines", async () => {
    const before = await everything();
    expect((await command(["look"], { about: [`${ANN.toUpperCase()} \r\n`] })).out).toContain("Account: Test Person");
    expect((await run(["delete", ANN, "account"], { answer: `${ANN}\n${ANN}` })).out).toContain("That is not the answer. Nothing was changed.");
    expect(await everything()).toEqual(before);
    expect((await run(["delete", ANN, "account"], { answer: `${ANN}\n` })).out).toContain("Done and saved.");
  });

  it("run nothing that is in an answer", async () => {
    const file = path.join(folder, "made");
    for (const typed of [`"x$(touch ${file})"@example.com`, `"x\`touch ${file}\`"@example.com`, `x$(touch<${file}>${file})@example.com`]) {
      const { out } = await command(["look"], { about: [typed] });
      expect(out).toContain(`You gave: ${typed.toLowerCase()}\n`);
    }
    expect(fs.existsSync(file)).toBe(false);
  });

  it("say in words which character is unusual, and where", () => {
    expect(unusual("Ann.O'Neil+1-x_$(y)@College.example")).toEqual([]);
    const told = (typed: string) => unusual(typed).join("\n");
    expect(told("\u0430nn@college.example")).toContain('  [\u0430]nn@college.example\n  Character 1 of the part before the @: "\u0430", a letter of the Cyrillic alphabet.');
    expect(told("ann@c\u03bfllege.example")).toContain('Character 2 of the part after the @: "\u03bf", a letter of the Greek alphabet.');
    expect(told("ren\u00e9@college.example")).toContain('Character 4 of the part before the @: "\u00e9", a letter with an accent');
    expect(told("rene\u0301@college.example")).toContain("Character 5 of the part before the @: an accent that is added");
    expect(told("a\u200bnn@college.example")).toContain("  a[?]nn@college.example\n  Character 2 of the part before the @: a space or an invisible character.");
    expect(told("ann\u00a0@college.example")).toContain("Character 4 of the part before the @: a space or an invisible character.");
    expect(told("o\u2019neil@college.example")).toContain('"\u2019", a special sign');
    // Becomes an ordinary k in small letters.
    expect(told("\u212aim@college.example")).toContain("Character 1 of the part before the @");
    expect(told("ann@xn--cllege-3ve.example")).toContain('has "xn--"');
  });

  it("show it for the address of the account and for the new one", async () => {
    const { out } = await run(["address", ANN, "ann@c\u043ellege.example"]);
    expect(out).toContain(`You gave: ${ANN}\n`);
    expect(out).toMatch(/You gave: ann@c\u043ellege\.example\nLOOK CLOSELY\.[^]*Character 2 of the part after the @/);
    expect((await run(["look", "\u0430nn@college.example"])).out).toContain("LOOK CLOSELY.");
  });
});

describe("the keyboard", () => {
  const START = "\x1b[200~", END = "\x1b[201~";
  function start() {
    const input = new PassThrough();
    let [shown, stopped] = ["", 0];
    const keys = keyboard(input, { write: (text) => (shown += text) }, () => void stopped++);
    return { input, keys, shown: () => shown, stopped: () => stopped };
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it.each([
    ["typed", ["an", "x\x7fn@b.co", "\r"], "ann@b.co\n"],
    ["pasted", [`${START}ann@b.co${END}`, "\r"], "ann@b.co\n"],
    ["pasted in pieces", ["\x1b[20", "0~ann@", "b.co\x1b", "[201~", "\r"], "ann@b.co\n"],
    ["pasted with a line break", [`${START}ann@b.co\r${END}`, "\r"], "ann@b.co\n\n"],
    ["pasted with several lines", [`${START}ann@b.co\rrm x\r${END}`, "\r"], "ann@b.co\nrm x\n\n"],
    ["several lines without the marks of a paste", ["ann@b.co\rrm", " x\r"], "ann@b.co\nrm x\n"],
    ["the arrows", ["a\x1b[Db\x1bOA", "\r"], "ab\n"],
    ["Ctrl+C", ["ann@b.co", "\x03"], null],
  ])("gives one answer: %s", async (_, pieces, expected) => {
    const { input, keys, stopped } = start();
    const answer = keys.ask("Whose address?");
    for (const piece of pieces) {
      input.write(piece);
      await settle();
    }
    expect(await answer).toBe(expected);
    expect(stopped()).toBe(0);
  });

  it("throws away what comes while nothing is asked, shows no control characters, and stops with Ctrl+C", async () => {
    const { input, keys, shown, stopped } = start();
    input.write("early@b.co\r");
    await settle();
    const answer = keys.ask("Whose address?");
    input.write(`${START}\x1b[2Ja\u202eb${END}\r`);
    expect(await answer).toBe("\x1b[2Ja\u202eb\n");
    expect(shown()).toContain("Whose address?");
    expect(shown()).not.toMatch(/early|\[2J.*\u202e|\x1b\[2J/);
    input.write("late@b.co\r");
    await settle();
    expect(stopped()).toBe(0);
    input.write("\x03");
    await settle();
    expect(stopped()).toBe(1);
    const closing = keys.close();
    input.write("rm x\r");
    await closing;
    expect(input.read()).toBeNull();
  });
});

/* Only with the stand-in: the real store has not been tried. */
describe("the decks in the store", () => {
  beforeAll(startFakeBlob);
  afterAll(stopFakeBlob);
  beforeEach(() => {
    resetFakeBlob();
    deployed();
  });
  const put = (...names: string[]) => names.forEach((f) => files.set(linkTo(f), Buffer.from("%PDF")));
  const mine = () => [deckName(final.id, "initial", 0), deckName(final.id, "final", 0), deckName(final.id, "initial", 1), `incoming/${final.id}-final-up9.pdf`];

  it("are deleted only after their entry, and no others with them", async () => {
    settings.pageSize = 2;
    const [a, b, c, d] = mine();
    const rest = ["store-check.txt", deckName(others.id, "initial", 0), deckName(`${final.id}9`, "initial", 0), `${final.id}-x/dvc/2027/app_other000-initial-u.pdf`];
    put(rest[0], a, rest[1], b, c, rest[2], d, rest[3]);
    const shown = `  attached · ${a}\n  attached · ${b}\n  replaced · ${c}\n  replaced · ${d}\n4 files.`;
    // Each line says that the entry still exists.
    expect((await run(["decks", ANN])).out).toContain(shown.replace(/^ {2}/gm, "  STILL IN THE DATABASE · "));

    const early = await run(["decks", ANN, "delete"], { answer: ANN });
    expect(early.out).toContain("No entry of this person has been deleted");
    // A list alone is not enough: the deletion was broken off, and the entry is still there.
    const list = path.join(folder, `decks-${encodeURIComponent(ANN).replaceAll("'", "%27")}.json`);
    fs.writeFileSync(list, JSON.stringify({ address: ANN, entries: [{ id: final.id, links: [], database: "x" }] }));
    expect((await run(["decks", ANN, "delete"], { answer: ANN })).out).toContain("No entry of this person has been deleted");
    expect(files.size).toBe(8);

    expect((await run(["delete", ANN, final.id], { answer: ANN })).out).toContain("Done and saved. Now delete the decks");
    for (const answer of ["", "yes", null]) expect((await run(["decks", ANN, "delete"], { answer })).out).toMatch(/not the answer\. No file was deleted\.$/);
    expect(files.size).toBe(8);
    const done = await run(["decks", ANN, "delete"], { answer: ANN });
    expect(done.out).toContain(shown);
    expect(done.out).toContain(`Left alone, because the database still has them: ${draft.id}`);
    expect(done.asked[0]).toContain("Only go on if the site uses this database now: on THIS COMPUTER. A copy has the same entries, and this would delete the live site's decks.");
    expect(done.out).toMatch(/Done\. The list can go now/);
    expect([...files.keys()].sort()).toEqual(rest.map((f) => linkTo(f)).sort());
    const again = await run(["decks", ANN, "delete"], { answer: ANN });
    expect(again.out).toMatch(/not in the store · .*\n.*\n0 files\.\nNo file was deleted\. The files are gone already, or this is another store\. Keep the list\.$/);
    expect(fs.existsSync(list)).toBe(true);
    expect(again.asked).toEqual([]);
  });

  it("are marked line by line when their entry still exists, also the ones that are missing", async () => {
    const [a, b, c] = mine();
    const old = "https://old.public.blob.vercel-storage.com/decks/first.pdf";
    await db.update(s.applications).set({ initialDeckUrl: old, finalDeckUrl: "/api/uploads/x/lost.pdf" }).where(eq(s.applications.id, draft.id));
    const kept = deckName(draft.id, "initial", 0);
    put(a, c, kept);
    await run(["delete", ANN, final.id], { answer: ANN });
    const { out } = await run(["decks", ANN]);
    expect(out.split("\n").filter((l) => / · /.test(l)).slice(-6).sort()).toEqual([
      `  STILL IN THE DATABASE · not in the store · ${old}`, "  STILL IN THE DATABASE · not in the store · /api/uploads/x/lost.pdf",
      `  STILL IN THE DATABASE · replaced · ${kept}`, `  attached · ${a}`, `  not in the store · /api/uploads/${b}`, `  replaced · ${c}`,
    ].sort());
    // Nothing of the entry that still exists is in the list to delete.
    expect((await run(["decks", ANN, "delete"], { answer: ANN })).out).not.toContain("STILL IN THE DATABASE");
    expect([...files.keys()]).toEqual([linkTo(kept)]);
  });

  it("stay when the list is someone else's, from another database, or can't be read", async () => {
    put(...mine());
    await run(["delete", ANN, final.id], { answer: ANN });
    const file = path.join(folder, `decks-${encodeURIComponent(ANN).replaceAll("'", "%27")}.json`);
    const good = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const bad of [{ ...good, address: anne.email }, { ...good, entries: [{ id: "", links: [], database: "x" }] }, []]) {
      fs.writeFileSync(file, JSON.stringify(bad));
      expect((await run(["decks", ANN, "delete"], { answer: ANN })).out).toContain("is not a list of decks for");
    }
    fs.writeFileSync(file, JSON.stringify({ ...good, entries: good.entries.map((e: Row) => ({ ...e, database: "another" })) }));
    expect((await run(["decks", ANN, "delete"], { answer: ANN })).out).toContain("made with another database");
    expect((await run(["decks", anne.email, "delete"], { answer: anne.email })).out).toContain("No entry of this person has been deleted");
    fs.writeFileSync(file, JSON.stringify(good));
    setStore("down");
    expect((await run(["decks", ANN, "delete"], { answer: ANN })).out).toMatch(/The store can't be read\. .*No file was deleted by this command\.$/);
    expect(files.size).toBe(4);
  });

  it("stay when the entry comes back while the command waits", async () => {
    put(...mine());
    await run(["delete", ANN, final.id], { answer: ANN });
    const { out } = await run(["decks", ANN, "delete"], { answer: ANN, during: () => makeApp(cycle, anne.id, { id: final.id }) });
    expect(out).toContain("No file was deleted. Run the command again.");
    expect(files.size).toBe(4);
  });
});
