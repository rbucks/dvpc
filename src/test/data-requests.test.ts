import { execFile } from "child_process";
import fs from "fs";
import { createRequire } from "module";
import type { AddressInfo } from "net";
import os from "os";
import path from "path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { files, linkTo, resetStore, server, settings, TOKEN } from "./blob-store";
import {
  actAs, authRequest, cookieFrom, db, eq, makeApp, makeCycle, makeRole, makeTenant, ownerPaths, s, signIn, testState, verifiedUser,
} from "./helpers";

/*
 * The blocks of "Requests About Personal Data" in RUNBOOK.md, section 10, run as they are
 * written there: in one real psql, which asks for the addresses, with COMMIT or ROLLBACK
 * typed after a block.
 */
const section = fs.readFileSync("RUNBOOK.md", "utf8").split("\n## 10. ")[1].split("\n## ")[0];
const blocks = [...section.matchAll(/^( *)```(sql|bash)\n([\s\S]*?)^ *```$/gm)].map(([, indent, language, text]) => ({
  language,
  text: text.split("\n").map((l) => l.slice(indent.length)).join("\n"),
}));
function only(part: string, language = "sql") {
  const found = blocks.filter((b) => b.language === language && b.text.includes(part));
  if (found.length !== 1) throw new Error(`${found.length} blocks with ${part}`);
  return found[0].text;
}
const ask = only("\\prompt 'Address on the account");
const look = only("PREPARE counts");
const askNew = only("\\prompt 'New address");
const lookNew = only("PREPARE addresses");
const change = only('UPDATE "user" SET email = :\'new\'');
const copy = only("jsonb_pretty");
const listDecks = only("decks.txt");
const askEntry = only("\\prompt 'Id of the entry");
const deleteAll = only('DELETE FROM "user"');
const keepScores = only("@removed.invalid");
const deleteEntry = only("RETURNING business_name");
const leaveTeams = only("RETURNING m.full_name");
const decksScript = only("decks()", "bash");
const changing = [change, deleteAll, keepScores, deleteEntry, leaveTeams];

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dvpc-requests-"));
fs.mkdirSync(path.join(folder, "pitch-requests"));
const kept = (name: string) => fs.readFileSync(path.join(folder, "pitch-requests", name), "utf8");
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

function run(command: string, args: string[], input: string, env: Record<string, string> = {}) {
  return new Promise<{ out: string; err: string }>((resolve) => {
    const child = execFile(command, args, { env: { PATH: process.env.PATH!, NODE_ENV: "test", ...env } }, (_e, out, err) => resolve({ out, err }));
    child.stdin!.end(input);
  });
}
/** Pastes blocks into one psql window and answers its questions in turn. */
async function psql(pasted: string[], answers: string[]) {
  const script = path.join(folder, "pasted.sql");
  fs.writeFileSync(script, pasted.join("\n").replaceAll("~/", `${folder}/`));
  return run("psql", ["-X", "-A", "-F", "|", "-P", "pager=off", "-f", script, process.env.DATABASE_URL!], answers.map((a) => `${a}\n`).join(""));
}
/** The tables of counts in the output, each as one list of numbers per column. */
const tables = (out: string, header: string) =>
  out.split(`${header}\n`).slice(1).map((t) => {
    const rows = t.split(/\n\(\d+ rows?\)/)[0].split("\n").map((r) => r.split("|").slice(2).map(Number));
    return rows[0].map((_, i) => rows.map((r) => r[i]));
  });
const counts = (out: string) => tables(out, "row|what|how_many").map((t) => t[0]);
const addresses = (out: string) => tables(out, "row|what|old_address|new_address");

const TABLES = [
  "user", "account", "session", "verification", "phone_verifications", "tenants", "tenant_memberships", "cycles", "cycle_roles", "applications",
  "application_members", "deck_uploads", "screening_assignments", "screening_scores", "judge_scores", "judge_recusals", "audience_votes", "communication_logs",
];
type Row = Record<string, unknown>;
async function everything() {
  const all: Record<string, Row[]> = {};
  for (const t of TABLES) all[t] = (await db.execute(sql.raw(`SELECT * FROM "${t}" ORDER BY id`))).rows as Row[];
  return all;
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

it("never saves by itself, and never shows a word that ends a block", () => {
  for (const b of changing) {
    expect(b).toMatch(/^BEGIN;\n/);
    expect(b).not.toMatch(/COMMIT|ROLLBACK|\bEND\b/);
  }
  for (const b of [ask, look, askNew, lookNew, copy, listDecks, askEntry]) expect(b).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/);
});

it("is linked from sections 5 and 7", () => {
  const text = fs.readFileSync("RUNBOOK.md", "utf8");
  for (const title of ["5", "7"]) {
    expect(text.split(`\n## ${title}. `)[1].split("\n## ")[0]).toContain("(#10-requests-about-personal-data)");
  }
});

it("looks a person up, however the address is typed, and changes nothing", async () => {
  const before = await everything();
  const { out, err } = await psql([ask, look], [`  ANN.O'Neil+Pitch@College.example `]);
  expect(err.replace(/Address on the account: /g, "")).toBe("");
  expect(out).toContain(`${ANN}|Test Person|t|`);
  expect(out).toContain(`${final.id}|2027|Ann's Cart|finalist|final|f|1st|f`);
  expect(out).toContain("2027|screener|" + ANN + "|t|invite waiting");
  expect(counts(out)).toEqual([[1, 4, 2, 3, 2, 1, 1, 0, 1, 1, 4, 1]]);
  expect(await everything()).toEqual(before);

  const judge = await psql([ask, look], [judy.email]);
  expect(judge.out).toContain("year|phase|results_out|screening_scores_given|final_scores_given\n2027|final|f|0|2\n");
  const boss = await psql([ask, look], [olga.email]);
  expect(boss.out).toMatch(/super_admin\|super_admins\|open_invites_they_sent\nolga@college.example\|Test Person\|t\|\+19255550123\|t\|1\|2\n/);
});

describe.each(["", "   ", "nobody@college.example", "%", "ann", "x' OR 'a'='a", "no account", "no address"])("with the wrong address %j", (typed) => {
  it("changes nothing", async () => {
    const before = await everything();
    const all = await psql(
      [ask, look, ...[deleteAll, keepScores, leaveTeams].map((b) => `${b}COMMIT;`), askEntry, `${deleteEntry}COMMIT;`, askNew, lookNew, `${change}COMMIT;`],
      [typed, final.id, "new@college.example"]
    );
    expect(all.err).not.toContain("ERROR");
    expect(all.out.match(/^COMMIT$/gm)).toHaveLength(5);
    expect(await everything()).toEqual(before);
  });
});

describe("a new address", () => {
  const NEW = "Ann.New+1@Other.example";
  const now = NEW.toLowerCase();
  const go = (typed: string, end: string, who = ANN) => psql([ask, look, askNew, lookNew, `${change}${end};`], [who, typed]);

  it("moves the account, its roles and its own team list, and nobody else's rows", async () => {
    await makeRole(cycle, ANN, "judge", { userId: ann.id });
    const before = await everything();
    const undone = await go(NEW, "ROLLBACK");
    expect(await everything()).toEqual(before);
    const { out, err } = await go(NEW, "COMMIT");
    expect(err).not.toContain("ERROR");
    expect(out).toContain(`${ANN}|${now}|t\n`);
    const first = [[1, 1, 1, 4, 1, 1, 1], [0, 0, 0, 0, 0, 0, 0]];
    const second = [[0, 0, 0, 0, 1, 1, 1], [1, 1, 1, 0, 0, 0, 0]];
    for (const shown of [undone.out, out]) expect(addresses(shown)).toEqual([first, first, second]);

    const after = await everything();
    const user = after.user.find((r) => r.id === ann.id)!;
    expect(user).toMatchObject({ email: now, email_verified: false });
    const gone = without(before, { account: goneWithAccount(ann).account, session: goneWithAccount(ann).session, verification: goneWithAccount(ann).verification });
    const moved = (r: Row, column: string, mine: boolean) => (mine ? { ...r, [column]: now } : r);
    expect(after).toEqual({
      ...gone,
      user: gone.user.map((r) => (r.id === ann.id ? { ...r, email: now, email_verified: false, updated_at: user.updated_at } : r)),
      cycle_roles: gone.cycle_roles.map((r) => moved(r, "invited_email", r.user_id === ann.id)),
      application_members: gone.application_members.map((r) => moved(r, "email", r.application_id === final.id && r.email === ANN)),
    });
  });

  it("opens nothing until the new address is confirmed, and nothing for the old one", async () => {
    await makeRole(cycle, ANN, "judge", { userId: ann.id });
    const waiting = await makeRole(cycle, now, "admin", { invitedBy: olga.id });
    const oldLinks = testState.outbox.filter((m) => m.to === ANN).map((m) => m.text.match(/https?:\/\/\S+/)![0]);
    // To confirm the address, to set a password, to sign in.
    expect(oldLinks.length).toBeGreaterThanOrEqual(3);
    const reset = await ownerPaths["password reset"](ANN);
    await go(NEW, "COMMIT");

    actAs(ann);
    expect(await getCurrentUser()).toBeNull();
    expect((await signIn(ANN)).status).toBe(401);
    expect((await signIn(now)).status).toBe(401);
    for (const link of oldLinks) expect(cookieFrom(await authRequest(link))).toBe("");
    expect((await reset()).status).toBe(400);
    const unopened = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.id, waiting.id));
    expect(unopened[0].userId).toBeNull();
    expect((await db.select().from(s.user).where(eq(s.user.id, ann.id)))[0].emailVerified).toBe(false);

    // The person sets a password with "Forgot password?" on the new address.
    expect((await (await ownerPaths["password reset"](now))()).status).toBe(200);
    const again = await signIn(now, "the-owner-chose-this");
    expect(again.status).toBe(200);
    actAs(again);
    const me = (await getCurrentUser())!;
    expect(me).toMatchObject({ id: ann.id, email: now, emailVerified: true });
    expect((await db.select().from(s.user).where(eq(s.user.id, ann.id)))[0].phoneNumber).toBeNull();
    expect(await getTenantUserRoles(me, tenant.id, cycle.id)).toMatchObject({ isJudge: true });
  });

  it.each(["ann.o'neil@college.example", "OLGA@college.example", ANN, "", "not an address", "a b@c.example"])("changes nothing for the new address %j", async (typed) => {
    const before = await everything();
    const { out, err } = await go(typed, "COMMIT");
    expect(err).not.toContain("ERROR");
    expect(out).toMatch(/old\|new\|can_change\n.*\|f\n/);
    expect(await everything()).toEqual(before);
  });

  it("stops with an error when the new address is already invited for the same role", async () => {
    await makeRole(cycle, now, "judge", { invitedBy: olga.id });
    const before = await everything();
    const { out, err } = await go(NEW, "COMMIT", judy.email);
    expect(err).toContain("duplicate key");
    expect(out).toMatch(/ROLLBACK\n$/);
    expect(await everything()).toEqual(before);
  });
});

describe("a copy", () => {
  const make = async (who: string) => {
    const { err } = await psql([ask, look, copy, listDecks], [who]);
    expect(err).not.toContain("ERROR");
    return { text: kept("copy.json"), json: JSON.parse(kept("copy.json")) };
  };

  it("holds what the page lists for an applicant, without secrets or what others wrote", async () => {
    const before = await everything();
    const { text, json } = await make(ANN);
    expect(await everything()).toEqual(before);
    expect(json.account).toMatchObject([{ email: ANN, confirmed: true, phone: "+19255550123" }]);
    expect(json.sign_ins).toHaveLength(1);
    expect(Object.keys(json.sign_ins[0]).sort()).toEqual(["browser", "ends", "ip", "renewed", "started"]);
    expect(json.applications.map((a: Row) => a.business_name)).toEqual(["Ann's Draft", "Ann's Cart"]);
    // The place is only a draft of the organizers until results are out.
    expect(json.applications[1]).toMatchObject({ place: null, peoples_choice: null, first_deck: "first.pdf", feedback: ["Nice idea"] });
    expect(json.applications[1].team).toEqual([
      { name: "Ann", email: ANN, college: "" }, { name: "Tim Mate", email: "tim@college.example", college: "" },
    ]);
    expect(json.listed_in_other_teams).toMatchObject([{ year: 2027, name: "Ann Listed", email: ANN }]);
    expect(json.roles_and_invites).toMatchObject([{ role: "screener", accepted: null }]);
    expect(json.emails).toMatchObject([{ subject: "For 0", text: "Open [link removed] now", status: "sent" }]);
    for (const row of [...before.session, ...before.verification, ...before.account, ...before.cycle_roles]) {
      for (const secret of [row.token, row.identifier, row.password, row.invite_token]) if (secret) expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/SECRET|PRIVATE NOTE|: (77|88)\b|sam@|judy@|olga@|Anne|cousin/);
    expect(kept("decks.txt").trim().split("\n")).toEqual([`${final.id}|${final.initialDeckUrl}|${final.finalDeckUrl}`, `${draft.id}||`]);
  });

  it("holds the results once they are out, and no feedback before mentoring", async () => {
    await db.update(s.cycles).set({ resultsPublished: true, phase: "completed" }).where(eq(s.cycles.id, cycle.id));
    expect((await make(ANN)).json.applications[1].place).toBe("1st");
    await db.update(s.cycles).set({ resultsPublished: false, phase: "screening" }).where(eq(s.cycles.id, cycle.id));
    expect((await make(ANN)).json.applications[1]).toMatchObject({ place: null, feedback: null });
  });

  it("holds a judge's own scores, without the teams, notes and reasons", async () => {
    const { text, json } = await make(judy.email);
    expect(json.scores_given).toHaveLength(2);
    expect(json.scores_given[0]).toMatchObject({ year: 2027, round: "final", total: 88 });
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
  /** Runs a block with ROLLBACK, then with COMMIT, and gives the counts before and after. */
  async function both(block: string, who: string, first: string[] = [], answers: string[] = []) {
    const before = await everything();
    const undone = await psql([ask, look, ...first, `${block}ROLLBACK;`], [who, ...answers]);
    expect(await everything()).toEqual(before);
    const done = await psql([ask, look, ...first, `${block}COMMIT;`], [who, ...answers]);
    expect(done.err).not.toContain("ERROR");
    expect(counts(done.out)).toEqual(counts(undone.out));
    const [looked, start, end] = counts(done.out);
    expect(start).toEqual(looked);
    return { before, start, end, after: await everything(), out: done.out };
  }

  it("removes an applicant and everything of theirs, and nobody else's", async () => {
    const { before, start, end, after } = await both(deleteAll, ANN);
    expect(end).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, ...start.slice(9)]);
    expect(after).toEqual(without(before, { ...goneWithEntries, ...goneWithAccount(ann) }));
    // Someone who signs up with the address again gets no role from before.
    const again = await verifiedUser(ANN);
    actAs(again);
    expect(await getTenantUserRoles((await getCurrentUser())!, tenant.id, cycle.id)).toMatchObject({ isScreener: false });
  });

  it("removes a judge's scores with the account", async () => {
    const { before, end, after } = await both(deleteAll, judy.email);
    expect(end[7]).toBe(0);
    const mine = (r: Row) => r.judge_user_id === judy.id;
    expect(after).toEqual(without(before, { ...goneWithAccount(judy), judge_scores: mine, judge_recusals: mine }));
  });

  it.each([["screener", () => sam], ["judge", () => judy], ["organizer", () => olga]] as const)("can keep the scores of a %s without the person", async (_, pick) => {
    const who = pick();
    await db.update(s.screeningAssignments).set({ recusalReason: "Knows them" }).where(eq(s.screeningAssignments.id, `sa${others.id}`));
    const { before, start, end, after } = await both(keepScores, who.email);
    expect(end).toEqual([1, 0, 0, 0, 0, 0, 0, start[7], 0, ...start.slice(9)]);
    const left = without(before, { ...goneWithAccount(who), user: () => false });
    expect({ ...after, user: [], judge_scores: [], judge_recusals: [], screening_assignments: [] }).toEqual(
      { ...left, user: [], judge_scores: [], judge_recusals: [], screening_assignments: [] }
    );
    const label = "Former screener or judge";
    const judged = (r: Row) => r.judge_user_id === who.id;
    expect(after.judge_scores).toEqual(before.judge_scores.map((r) => (judged(r) ? { ...r, judge_name: label } : r)));
    expect(after.judge_recusals).toEqual(before.judge_recusals.map((r) => (judged(r) ? { ...r, reason: "Reason deleted" } : r)));
    expect(after.screening_assignments).toEqual(before.screening_assignments.map((r) =>
      r.screener_user_id === who.id && r.recusal_reason ? { ...r, recusal_reason: "Reason deleted" } : r));
    expect(after.user.filter((r) => r.id !== who.id)).toEqual(before.user.filter((r) => r.id !== who.id));
    const empty = after.user.find((r) => r.id === who.id)!;
    expect(empty).toMatchObject({ name: label, email: `removed-${who.id}@removed.invalid`, email_verified: false, is_super_admin: false, phone_number: null });
    expect(JSON.stringify(after)).not.toContain(who.email);
    expect((await signIn(who.email)).status).toBe(401);
  });

  it("removes only the entry that is named, and only if it is theirs", async () => {
    const { before, start, end, after, out } = await both(deleteEntry, ANN, [askEntry], [` ${final.id} `]);
    expect(out).toContain("Ann's Cart\n(1 row)\nDELETE 1");
    expect(end).toEqual([1, start[1], 1, 1, 0, 0, ...start.slice(6)]);
    const gone = (r: Row) => r.application_id === final.id;
    expect(after).toEqual(without(before, {
      applications: (r) => r.id === final.id, application_members: gone, screening_assignments: gone,
      screening_scores: goneWithEntries.screening_scores, judge_scores: gone, audience_votes: gone,
    }));
    for (const wrong of ["", others.id, "%"]) {
      const refused = await psql([ask, look, askEntry, `${deleteEntry}COMMIT;`], [ANN, wrong]);
      expect(refused.out).toContain("DELETE 0");
    }
    expect(await everything()).toEqual(after);
  });

  it("takes a team member without an account out of every team, then the rest under the address", async () => {
    const { before, start, end, after, out } = await both(leaveTeams, "TIM@college.example");
    expect(start[9]).toBe(2);
    expect(end).toEqual([...start.slice(0, 9), 0, ...start.slice(10)]);
    expect(out).toContain("Tim Mate\nTim Mate\n(2 rows)");
    const listed = without(before, { application_members: (r) => r.email === "tim@college.example" });
    expect(after).toEqual(listed);
    await both(deleteAll, "tim@college.example");
    expect(await everything()).toEqual(without(listed, { communication_logs: (r) => r.recipient === "tim@college.example" }));
  });

  it("does not take an applicant out of their own team", async () => {
    const { before, after } = await both(leaveTeams, ANN);
    expect(after).toEqual(without(before, { application_members: (r) => r.full_name === "Ann Listed" }));
  });

  it("removes an invite nobody accepted", async () => {
    const { before, after } = await both(deleteAll, "ivy@college.example");
    const ivy = "ivy@college.example";
    expect(after).toEqual(without(before, { cycle_roles: (r) => r.invited_email === ivy, communication_logs: (r) => r.recipient === ivy }));
  });
});

/* Only with the stand-in: the real store has not been tried. */
describe("the decks in the store", () => {
  let preload: string;
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    // Sends the requests of the real @vercel/blob package to the stand-in.
    const undici = createRequire(createRequire(import.meta.url).resolve("@vercel/blob")).resolve("undici");
    preload = path.join(folder, "stand-in.cjs");
    fs.writeFileSync(preload, `
      const undici = require(${JSON.stringify(undici)});
      const origin = "http://127.0.0.1:${(server.address() as AddressInfo).port}";
      class Redirect extends undici.Agent {
        dispatch(opts, handler) {
          return super.dispatch({ ...opts, origin, headers: { ...opts.headers, "x-real-origin": new URL(opts.origin).host } }, handler);
        }
      }
      undici.setGlobalDispatcher(new Redirect());`);
  });
  afterAll(async () => {
    resetStore();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const decks = (args = "") =>
    run("bash", ["-c", `${decksScript}\ndecks ${args}`], "", { HOME: folder, BLOB_READ_WRITE_TOKEN: TOKEN, NODE_OPTIONS: `--require ${preload}`, VERCEL_BLOB_RETRIES: "0" });

  it("finds current and replaced decks, and deletes them and no others", async () => {
    resetStore();
    settings.pageSize = 2;
    const mine = [deckName(final.id, "initial", 0), deckName(final.id, "final", 0), deckName(final.id, "initial", 1), `incoming/${final.id}-final-up9.pdf`];
    const rest = ["store-check.txt", deckName(others.id, "initial", 0), deckName(`${final.id}9`, "initial", 0), `${final.id}-x/dvc/2027/app_other000-initial-u.pdf`];
    for (const f of [rest[0], mine[0], rest[1], mine[1], mine[2], rest[2], mine[3], rest[3]]) files.set(linkTo(f), Buffer.from("%PDF"));

    await psql([ask, look, askEntry, listDecks], [ANN, final.id]);
    const listed = await decks();
    expect(listed.err).toBe("");
    expect(listed.out).toBe(`current  ${mine[0]}\ncurrent  ${mine[1]}\nreplaced ${mine[2]}\nreplaced ${mine[3]}\n1 entries, 4 files\n`);
    expect(files.size).toBe(8);

    expect((await decks("delete")).out).toMatch(/deleted 4\n$/);
    expect([...files.keys()].sort()).toEqual(rest.map((f) => linkTo(f)).sort());
    const after = await decks();
    expect(after.out).toBe(`NOT FOUND ${final.initialDeckUrl}\nNOT FOUND ${final.finalDeckUrl}\n1 entries, 0 files\n`);
  });

  it("finds nothing for a wrong address or entry, and stops at a list it can't read", async () => {
    resetStore();
    files.set(linkTo(deckName(final.id, "initial", 0)), Buffer.from("%PDF"));
    for (const [who, entry] of [["", ""], ["nobody@college.example", ""], [ANN, others.id]]) {
      await psql([ask, look, askEntry, listDecks], [who, entry]);
      expect((await decks("delete")).out).toBe("0 entries, 0 files\n");
    }
    fs.writeFileSync(path.join(folder, "pitch-requests", "decks.txt"), "a|b\n");
    expect((await decks("delete")).err).toContain("decks.txt is not a list of decks");
    expect(files.size).toBe(1);
  });
});
