import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as cyclesRoute from "@/app/api/tenants/[tenant]/admin/cycles/route";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import { POST as inviteAgain } from "@/app/api/tenants/[tenant]/admin/roster/email/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as leaderboard } from "@/app/api/tenants/[tenant]/admin/screening/leaderboard/route";
import { newId } from "@/lib/id";
import { AdminConsoleClient } from "@/components/AdminConsoleClient";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, testState, verifiedUser } from "./helpers";

/*
 * Runs the real console component against the real routes, without a browser. These are
 * just enough of React's hooks for one component; child components are not rendered.
 */
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  at: 0,
  effects: [] as (() => void)[],
}));
vi.mock("react", async (original) => {
  const same = (a: unknown[] | undefined, b: unknown[]) => a?.every((x, i) => Object.is(x, b[i]));
  const memo = (value: unknown, deps: unknown[]) => {
    const i = hooks.at++;
    const old = hooks.slots[i] as { value: unknown; deps: unknown[] } | undefined;
    if (old && same(old.deps, deps)) return { value: old.value, fresh: false };
    hooks.slots[i] = { value, deps };
    return { value, fresh: true };
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (initial: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = initial;
      return [hooks.slots[i], (next: unknown) => {
        hooks.slots[i] = typeof next === "function" ? next(hooks.slots[i]) : next;
      }];
    },
    useCallback: (fn: unknown, deps: unknown[]) => memo(fn, deps).value,
    useEffect: (fn: () => void, deps: unknown[]) => {
      if (memo(null, deps).fresh) hooks.effects.push(fn);
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

type User = Awaited<ReturnType<typeof verifiedUser>>;
type El = ReactElement<Record<string, unknown>>;
let n = 0;
let slug: string;
let admin: User;
let other: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let next: typeof cycle;
let props: Parameters<typeof AdminConsoleClient>[0];
let team: Record<string, string>;
let pending: Promise<unknown>[];

const routes: [string, string, unknown][] = [
  ["GET", "deliberation", deliberation], ["GET", "roster", roster.GET],
  ["POST", "roster", roster.POST], ["POST", "roster/email", inviteAgain],
  ["PATCH", "roster", roster.PATCH], ["DELETE", "roster", roster.DELETE],
  ["GET", "screening/leaderboard", leaderboard], ["POST", "finalists", finalists],
  ["POST", "results", results], ["PATCH", "cycles", cyclesRoute.PATCH],
];

beforeEach(async () => {
  Object.assign(hooks, { slots: [], at: 0, effects: [] });
  pending = [];
  slug = `console${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "final" });
  next = await makeCycle(tenant.id, { isActive: false, year: 2028 });
  [admin, other] = [await verifiedUser(`one${n}@school.edu`), await verifiedUser(`two${n}@school.edu`)];
  for (const c of [cycle, next]) {
    for (const u of [admin, other]) await makeRole(c, u.email, "admin", { userId: u.id });
  }
  lead = await verifiedUser(`lead${n}@student.edu`);
  team = {};
  for (const name of ["Alpha", "Beta", "Gamma", "Delta"]) {
    team[name] = (await makeApp(cycle, lead.id, { status: "finalist", businessName: name })).id;
  }
  props = JSON.parse(JSON.stringify({ tenant, canEditDomain: false, activeCycle: cycle, allCycles: [next, cycle] }));
  vi.stubGlobal("fetch", (address: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? "GET";
    const [url, query] = address.split("?");
    const route = routes.find(([m, p]) => m === method && url === `/api/tenants/${slug}/admin/${p}`);
    if (!route) throw new Error(`no route for ${method} ${url}`);
    const response = call(route[2] as never, admin, { tenant: slug }, {
      method, body: init.body && JSON.parse(init.body), search: query && `?${query}`,
    }).then((r) => ({ ok: r.status < 400, json: async () => r.json }));
    pending.push(response);
    return response;
  });
  testState.outbox.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

function render(): El {
  hooks.at = 0;
  return AdminConsoleClient(props) as El;
}
/** Renders and runs effects until every click and request has finished. */
async function settle() {
  render();
  while (hooks.effects.length || pending.length) {
    hooks.effects.splice(0).forEach((run) => run());
    await Promise.all(pending.splice(0));
    // Lets the component handle the responses, which may start more requests.
    await new Promise((r) => setTimeout(r));
    render();
  }
}
function* elements(node: unknown): Generator<El> {
  if (Array.isArray(node)) for (const x of node) yield* elements(x);
  else if (node && typeof node === "object" && "props" in node) {
    yield node as El;
    yield* elements((node as El).props.children);
  }
}
const text = (node: unknown): string =>
  Array.isArray(node) ? node.map(text).join("")
  : typeof node === "string" || typeof node === "number" ? String(node)
  : node && typeof node === "object" && "props" in node ? text((node as El).props.children) : "";
/** The output of each child component with this name. */
const components = (node: unknown, name: string) =>
  [...elements(node)]
    .filter((e) => typeof e.type === "function" && e.type.name === name)
    .map((e) => (e.type as (props: unknown) => unknown)(e.props));
const buttons = (within: unknown = render()) => [...elements(within)].filter((e) => e.type === "button");
const dialog = () => [...elements(render())].find((e) => e.props.role === "dialog");
const rowOf = (name: string) =>
  [...elements(render())].find((e) => e.type === "tr" && text(e).includes(name) && buttons(e).length > 0);
async function click(label: string, within?: unknown) {
  const button = buttons(within).find((b) => text(b).includes(label));
  if (!button) throw new Error(`no button "${label}" in: ${buttons(within).map(text).join(" | ")}`);
  expect(button.props.disabled, label).toBeFalsy();
  pending.push(Promise.resolve((button.props.onClick as () => unknown)()));
  await settle();
}
const selects = () => [...elements(render())].filter((e) => e.type === "select").slice(-4);
const shown = () => selects().map((e) => e.props.value);
const choose = (i: number, name: string) =>
  (selects()[i].props.onChange as (e: unknown) => void)({ target: { value: team[name] ?? "" } });
const [FIRST, SECOND, THIRD, CHOICE] = [0, 1, 2, 3];

const award = (winners: Record<string, string>, cycleId = cycle.id) =>
  call(results, other, { tenant: slug }, {
    body: {
      cycleId, firstPlaceId: null, secondPlaceId: null, thirdPlaceId: null, peoplesChoiceId: null,
      publish: false, ...winners,
    },
  });
const stored = async (id = cycle.id) => {
  const rows = await db.select().from(s.applications).where(eq(s.applications.cycleId, id));
  const name = (test: (r: (typeof rows)[number]) => boolean) => rows.find(test)?.businessName ?? null;
  return [
    name((r) => r.awardRank === "1st"), name((r) => r.awardRank === "2nd"),
    name((r) => r.awardRank === "3rd"), name((r) => r.isPeoplesChoiceWinner),
  ];
};

it("publishes the organizer's unsaved picks, after listing all four winners", async () => {
  await settle();
  await click("Deliberation & Results");
  choose(SECOND, "Beta");
  choose(CHOICE, "Alpha");
  // Another organizer saves other winners meanwhile. The old screen took all three places.
  await award({ firstPlaceId: team.Gamma, secondPlaceId: team.Alpha, thirdPlaceId: team.Delta });
  await click("Publish Results");
  expect(shown()).toEqual([team.Gamma, team.Beta, team.Delta, team.Alpha]);
  const message = text(dialog());
  expect(message).toContain("1st Place: Gamma");
  expect(message).toContain("2nd Place: BetaThis replaces the saved choice, Alpha.");
  expect(message).toContain("3rd Place: Delta");
  expect(message).toContain("People's Choice: Alpha");
  await click("Yes, Publish");
  expect(await stored()).toEqual(["Gamma", "Beta", "Delta", "Alpha"]);
});

it("says so when a chosen team has left, and publishes nobody in its place", async () => {
  await award({ firstPlaceId: team.Alpha });
  await settle();
  await click("Deliberation & Results");
  choose(FIRST, "Beta");
  await db.update(s.applications).set({ status: "withdrawn" }).where(eq(s.applications.id, team.Beta));
  await click("Publish Results");
  expect(text(dialog())).toContain("1st Place: No winnerThe team you chose is no longer a finalist.");
  await click("Yes, Publish");
  expect(await stored()).toEqual([null, null, null, null]);
});

it("does not let a team win two places", async () => {
  await settle();
  await click("Deliberation & Results");
  choose(FIRST, "Beta");
  choose(THIRD, "Beta");
  await click("Publish Results");
  expect(text(dialog())).toContain("Beta is chosen for more than one place");
  expect(buttons(dialog()).find((b) => text(b).includes("Yes, Publish"))!.props.disabled).toBe(true);
});

it("says when two judge entries belong to one account", async () => {
  await makeRole(cycle, lead.email, "judge", { userId: lead.id, displayName: "Lee", acceptedAt: new Date(1) });
  const spare = await makeRole(cycle, `lee${n}@home.test`, "judge", {
    userId: lead.id, displayName: "Lee Home", acceptedAt: new Date(2),
  });
  await settle();
  await click("Deliberation & Results");
  expect(text(components(render(), "SameJudgeNotice")[0])).toContain(
    `Lee is also on the roster as Lee Home (lee${n}@home.test)`
  );
  await click("Screening & Roster");
  expect(text(render())).toContain(`Same account as Lee (${lead.email}). They count as one judge, Lee.`);
  const removeSpare = [...elements(render())].find((e) => e.props["aria-label"] === "Remove Lee Home")!;
  (removeSpare.props.onClick as () => void)();
  expect(text(dialog())).toContain("They stay a judge, with the same scores");
  expect(spare.isActive).toBe(true);
});

const memberRow = (email: string) =>
  [...elements(render())].filter((e) => e.type === "div" && text(e).includes(email) && buttons(e).length > 0).at(-1)!;
/** An admin with a pending judge invite this year and a screener invite from another year. */
async function adminWithInvites() {
  await makeRole(cycle, `judge${n}@mail.test`, "judge", { invitedBy: other.id });
  await makeRole(next, `screener${n}@mail.test`, "screener", { invitedBy: other.id });
  await makeRole(cycle, `kept${n}@mail.test`, "judge", { invitedBy: admin.id });
  await settle();
  await click("Screening & Roster");
}
const invitesLeft = async () =>
  (await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.tenantId, cycle.tenantId)))
    .filter((r) => !r.userId).map((r) => r.invitedEmail).sort();

it.each([
  ["Deactivate", "Yes, Deactivate"], ["Remove", "Yes, Remove"],
])("%s on an admin first names every invite it cancels, in any year", async (action, confirm) => {
  await adminWithInvites();
  const before = await invitesLeft();
  // Sent after this page was loaded.
  await makeRole(cycle, `late${n}@mail.test`, "admin", { invitedBy: other.id });
  await click(action, memberRow(other.email));
  const [warning] = components(dialog(), "InvitesToCancel").map(text);
  for (const line of [`judge${n}@mail.test (judge)`, `late${n}@mail.test (admin)`, `screener${n}@mail.test (screener, 2028)`]) {
    expect(warning).toContain(line);
  }
  expect(warning).not.toContain("kept");
  if (action === "Deactivate") expect(text(dialog())).toContain("does not bring back cancelled invites");
  await click("Cancel", dialog());
  expect(await invitesLeft()).toEqual([...before, `late${n}@mail.test`].sort());

  await click(action, memberRow(other.email));
  await click(confirm, dialog());
  expect(dialog()).toBeUndefined();
  expect(await invitesLeft()).toEqual([`kept${n}@mail.test`]);
});

it.each([
  ["Deactivate", "Yes, Deactivate"], ["Remove", "Yes, Remove"],
])("%s on an admin lists the cancelled invites afterwards", async (action, confirm) => {
  await adminWithInvites();
  await click(action, memberRow(other.email));
  if (dialog()) await click(confirm, dialog());
  const page = text(render());
  expect(page).toContain("Pending invites they had sent no longer work:");
  expect(page).toContain(`judge${n}@mail.test (judge)`);
  expect(page).toContain(`screener${n}@mail.test (screener)`);
});

it("Deactivate on a judge and Reactivate need no confirmation", async () => {
  await makeRole(cycle, lead.email, "judge", { userId: lead.id });
  await settle();
  await click("Screening & Roster");
  await click("Deactivate", memberRow(lead.email));
  expect(dialog()).toBeUndefined();
  expect(text(render())).toContain(`Deactivated ${lead.email}.`);
  await click("Reactivate", memberRow(lead.email));
  expect(text(render())).toContain(`Reactivated ${lead.email}.`);
});

it("names removed scores beside the winners and before publishing", async () => {
  await makeRole(cycle, lead.email, "judge", { userId: lead.id, displayName: "Lee" });
  await db.insert(s.judgeRecusals).values({
    id: newId("jr"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team.Beta,
    judgeUserId: lead.id, reason: "I know them", removedScore: true,
  });
  await settle();
  await click("Deliberation & Results");
  const notice = (within: unknown) => text(components(within, "RemovedScoresNotice")[0]);
  expect(notice(render())).toContain("Beta: Lee");
  await click("Publish Results");
  expect(notice(dialog())).toContain("Beta: Lee");
});

it("marks a judge who recused in screening, and does not list their score as missing", async () => {
  await makeRole(cycle, lead.email, "judge", { userId: lead.id, displayName: "Lee" });
  await db.insert(s.screeningAssignments).values(Object.values(team).map((applicationId) => ({
    id: newId("sa"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId, screenerUserId: lead.id,
    status: "recused" as const, recusalReason: "I know them",
  })));
  await settle();
  await click("Deliberation & Results");
  expect(text(render())).toContain("Recused in screening");
  expect(text(components(render(), "MissingScoresNotice")[0])).not.toContain("Lee");
});

it("names scores that are not counted beside the winners and before publishing", async () => {
  await db.insert(s.judgeScores).values({
    id: newId("js"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team.Beta,
    judgeUserId: lead.id, scores: {}, totalScore: 10, isDraft: false, submittedAt: new Date(),
  });
  await settle();
  await click("Deliberation & Results");
  const notice = (within: unknown) => text(components(within, "UncountedScoresNotice")[0]);
  expect(notice(render())).toMatch(new RegExp(`Beta:.*${lead.email}`));
  await click("Publish Results");
  expect(notice(dialog())).toMatch(new RegExp(`Beta:.*${lead.email}`));
});

it("shows averages with two decimals, so different ones look different", async () => {
  const people = [admin, other, lead, await verifiedUser(`four${n}@school.edu`)];
  for (const u of people) await makeRole(cycle, u.email, "judge", { userId: u.id });
  const give = (name: string, totals: number[]) =>
    db.insert(s.judgeScores).values(totals.map((totalScore, i) => ({
      id: newId("js"), tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: team[name],
      judgeUserId: people[i].id, scores: {}, totalScore, isDraft: false, submittedAt: new Date(),
    })));
  await give("Alpha", [41, 41, 42]); // 41.333
  await give("Beta", [41, 41, 41, 42]); // 41.25
  await give("Gamma", [30, 31]);
  await give("Delta", [30, 31]);
  const reviewed = await makeApp(cycle, lead.id, { status: "under_review", businessName: "Reviewed" });
  for (const [i, totalScore] of [41, 41, 42].entries()) {
    const assignmentId = newId("sa");
    const ids = { tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: reviewed.id, screenerUserId: people[i].id };
    await db.insert(s.screeningAssignments).values({ id: assignmentId, ...ids });
    await db.insert(s.screeningScores).values({
      id: newId("ss"), assignmentId, scores: {}, totalScore, isDraft: false, submittedAt: new Date(),
    });
  }
  await settle();
  await click("Deliberation & Results");
  const line = (name: string) =>
    text([...elements(render())].find((e) => e.type === "tr" && text(e).includes(name)));
  expect(line("Alpha")).toMatch(/^#1 Alpha.*41\.33$/);
  expect(line("Beta")).toMatch(/^#2 Beta.*41\.25$/);
  expect(line("Gamma")).toMatch(/^#3 TieGamma.*30\.50$/);
  await click("Screening & Roster");
  expect(text(rowOf("Reviewed"))).toContain("41.33");
});

it("does not carry picks into another cycle", async () => {
  const theirs = await makeApp(next, lead.id, { status: "finalist", businessName: "Omega", awardRank: "1st" });
  await settle();
  await click("Deliberation & Results");
  choose(FIRST, "Alpha");
  choose(SECOND, "Beta");
  choose(CHOICE, "Gamma");
  await click("Overview & Cycle");
  await click("Activate Cycle");
  await click("Deliberation & Results");
  expect(shown()).toEqual([theirs.id, "", "", ""]);
  await click("Publish Results");
  await click("Yes, Publish");
  expect(await stored(next.id)).toEqual(["Omega", null, null, null]);
  expect(await stored()).toEqual([null, null, null, null]);
});

it("stops when another organizer has switched the cycle", async () => {
  await makeApp(next, lead.id, { status: "finalist", businessName: "Omega" });
  await settle();
  await click("Deliberation & Results");
  choose(FIRST, "Alpha");
  await call(cyclesRoute.PATCH, other, { tenant: slug }, {
    method: "PATCH", body: { cycleId: next.id, isActive: true },
  });
  await click("Publish Results");
  expect(dialog()).toBeUndefined();
  expect(text(render())).toContain("The active cycle has changed. Nothing was published.");
});

it("shows a failed finalist email and sends it again", async () => {
  await makeApp(cycle, lead.id, { status: "under_review", businessName: "Newcomer" });
  await settle();
  await click("Screening & Roster");
  testState.emailMode = "error";
  await click("Promote Finalist", rowOf("Newcomer"));
  expect(text(rowOf("Newcomer"))).toContain("Email failed");
  expect(text(render())).toContain("The email could not be sent.");
  testState.emailMode = "ok";
  await click("Send Email Again", rowOf("Newcomer"));
  expect(text(rowOf("Newcomer"))).toContain("Email sent");
  expect(buttons(rowOf("Newcomer")).map(text)).not.toContain("Send Email Again");
  expect(testState.outbox).toHaveLength(2);
});

it("asks before sending again when the email may have arrived", async () => {
  await makeApp(cycle, lead.id, { status: "under_review", businessName: "Newcomer" });
  await settle();
  await click("Screening & Roster");
  testState.emailMode = "throw";
  await click("Promote Finalist", rowOf("Newcomer"));
  expect(text(rowOf("Newcomer"))).toContain("Email not confirmed");
  testState.emailMode = "ok";
  await click("Send Email Again", rowOf("Newcomer"));
  expect(testState.outbox).toHaveLength(1);
  expect(text(dialog())).toContain("may already have arrived");
  await click("Yes, Send Again", dialog());
  expect(testState.outbox).toHaveLength(2);
});

/** Fills in the invite form and sends it. */
async function sendInvite(email: string) {
  const form = [...elements(render())].find((e) => e.type === "form" && text(e).includes("Send Invite"))!;
  const field = [...elements(form)].find((e) => e.props.type === "email")!;
  (field.props.onChange as (e: unknown) => void)({ target: { value: email } });
  const ready = [...elements(render())].find((e) => e.type === "form" && text(e).includes("Send Invite"))!;
  pending.push(Promise.resolve((ready.props.onSubmit as (e: unknown) => unknown)({ preventDefault() {} })));
  await settle();
}
/** The innermost block about this address that has buttons. */
const memberOf = (email: string) =>
  [...elements(render())]
    .filter((e) => e.type === "div" && text(e).includes(email) && buttons(e).length > 0).at(-1);

it("shows a failed invite email, keeps the invite, and sends the same link again once", async () => {
  await settle();
  await click("Screening & Roster");
  testState.emailMode = "error";
  await sendInvite("guest@school.edu");
  expect(text(render())).toContain("The invite for guest@school.edu is saved, but the email could not be sent.");
  expect(text(render())).not.toContain("Invited guest@school.edu");
  expect(text(memberOf("guest@school.edu"))).toContain("Email failed");
  testState.emailMode = "ok";
  await click("Send Email Again", memberOf("guest@school.edu"));
  expect(text(render())).toContain("Sent the email to guest@school.edu.");
  expect(text(memberOf("guest@school.edu"))).toContain("Email sent");
  expect(buttons(memberOf("guest@school.edu")).map(text)).not.toContain("Send Email Again");
  expect(testState.outbox).toHaveLength(2);
  expect(testState.outbox[1]).toEqual(testState.outbox[0]);
});

it("asks before sending an invite again that may have arrived", async () => {
  await settle();
  await click("Screening & Roster");
  testState.emailMode = "throw";
  await sendInvite("guest@school.edu");
  expect(text(render())).toContain("we could not confirm that the email was sent");
  testState.emailMode = "ok";
  await click("Send Email Again", memberOf("guest@school.edu"));
  expect(testState.outbox).toHaveLength(1);
  expect(text(dialog())).toContain("may already have arrived");
  await click("Yes, Send Again", dialog());
  expect(testState.outbox).toHaveLength(2);
  expect(testState.emailKeys[1]).toBe(testState.emailKeys[0]);
});

it("offers only Restore for a withdrawn team, and explains it first", async () => {
  await makeApp(cycle, lead.id, { status: "withdrawn", businessName: "Returning" });
  await settle();
  await click("Screening & Roster");
  expect(buttons(rowOf("Returning")).map(text)).toEqual(["Restore"]);
  await click("Restore", rowOf("Returning"));
  const message = text(dialog());
  for (const word of ["finalist or alternate place", "pitch order", "confirmation", "Judge scores", "award", "no email is sent"]) {
    expect(message).toContain(word);
  }
  await click("Yes, Restore", dialog());
  expect(text(rowOf("Returning"))).toContain("under_review");
  expect(text(render())).toContain(`Restored "Returning" to under review.`);
  expect(testState.outbox).toEqual([]);
});
