import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, renderedText, s, verifiedUser,
} from "./helpers";
import { GET as adminDetail } from "@/app/api/tenants/[tenant]/admin/applications/[id]/route";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { PUT as judge } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { POST as judgeRecuse } from "@/app/api/tenants/[tenant]/judging/[applicationId]/recuse/route";
import { PUT as screen } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/route";
import { POST as screenerRecuse } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/recuse/route";
import JudgePage from "@/app/[tenant]/judge/page";
import ScreenPage from "@/app/[tenant]/screen/page";
import { JudgeScoringClient } from "@/components/JudgeScoringClient";
import { RecusalWarning } from "@/components/RecusalWarning";
import { ScreenerWorkspaceClient } from "@/components/ScreenerWorkspaceClient";

// Just enough of React's state to click through one component without a browser.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = hooks.at++;
    if (!(i in hooks.slots)) hooks.slots[i] = initial;
    return [hooks.slots[i], (next: unknown) => {
      hooks.slots[i] = typeof next === "function" ? next(hooks.slots[i]) : next;
    }];
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

type El = ReactElement<Record<string, unknown>>;
function* elements(node: unknown): Generator<El> {
  if (Array.isArray(node)) for (const x of node) yield* elements(x);
  else if (node && typeof node === "object" && "props" in node) {
    yield node as El;
    yield* elements((node as El).props.children);
  }
}

let n = 0;
beforeEach(() => Object.assign(hooks, { slots: [], at: 0 }));

it.each(["screener", "judge"] as const)("a %s is told what recusing does, and it does that", async (role) => {
  const p = { tenant: `warn${++n}` };
  const cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  const [boss, person] = [await verifiedUser(`boss${n}@school.edu`), await verifiedUser(`p${n}@school.edu`)];
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  await makeRole(cycle, person.email, role, { userId: person.id });
  const app = await makeApp(cycle, boss.id, { status: "finalist", externalDeckUrl: "https://slides.example/x" });
  const assignmentId = `sa_warn${n}`;
  await db.insert(s.screeningAssignments).values({
    id: assignmentId, tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: app.id, screenerUserId: person.id,
  });
  const as = {
    screener: {
      Page: ScreenPage, Client: ScreenerWorkspaceClient, params: { ...p, assignmentId }, score: screen,
      recuse: screenerRecuse, rubric: cycle.screeningRubric,
      left: () => db.select().from(s.screeningScores).where(eq(s.screeningScores.assignmentId, assignmentId)),
    },
    judge: {
      Page: JudgePage, Client: JudgeScoringClient, params: { ...p, applicationId: app.id }, score: judge,
      recuse: judgeRecuse, rubric: cycle.finalRubric,
      left: () => db.select().from(s.judgeScores).where(eq(s.judgeScores.applicationId, app.id)),
    },
  }[role];
  const save = () =>
    call(as.score as never, person, as.params, {
      method: "PUT", body: { scores: Object.fromEntries(as.rubric.map((c) => [c.key, 4])), submit: true },
    });
  expect((await save()).status).toBe(200);
  actAs(person);
  const page = async () => renderedText(await as.Page({ params: Promise.resolve(p) }));
  expect(await page()).toContain("https://slides.example/x");
  const props = findProps(await as.Page({ params: Promise.resolve(p) }), as.Client.name);
  const render = () => {
    hooks.at = 0;
    return as.Client(props as never);
  };
  const button = [...elements(render())].find(
    (e) => e.type === "button" && renderedText(e).includes("Recuse myself")
  )!;
  (button.props.onClick as () => void)();

  const warning = [...elements(render())].find((e) => e.type === RecusalWarning);
  expect(warning, "a warning").toBeDefined();
  const words = renderedText(RecusalWarning(warning!.props as { hasScore: boolean }));
  expect(words.includes("also holds for the live final")).toBe(role === "screener");
  for (const said of ["not be able to score", "score you gave it is deleted", "deck closes", "organizers see the reason", "cannot be undone"]) {
    expect(words).toContain(said);
  }

  // Each statement, against what the site does.
  expect((await call(as.recuse as never, person, as.params, { body: { reason: "They are family" } })).status).toBe(200);
  expect((await save()).status).toBe(400);
  expect(await as.left()).toEqual([]);
  actAs(person);
  expect(await page()).not.toContain("https://slides.example/x");
  const seen = role === "judge"
    ? await call(deliberation, boss, p)
    : await call(adminDetail, boss, { ...p, id: app.id });
  expect(seen.text).toContain("They are family");
});

it("a judge reads that their recusal as a screener carries over, and gets no scoring form", async () => {
  const p = { tenant: `warn${++n}` };
  const cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  const person = await verifiedUser(`p${n}@school.edu`);
  await makeRole(cycle, person.email, "judge", { userId: person.id });
  const app = await makeApp(cycle, person.id, { status: "finalist" });
  await db.insert(s.screeningAssignments).values({
    id: `sa_warn${n}`, tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: app.id, screenerUserId: person.id,
    status: "recused", recusalReason: "They are family",
  });
  actAs(person);
  const props = findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient")!;
  Object.assign(hooks, { slots: [], at: 0 });
  const seen = renderedText(JudgeScoringClient(props as never));
  for (const said of ["as a screener", "They are family", "carries over from screening", "0\n / \n0\n Scored"]) {
    expect(seen).toContain(said);
  }
  expect(seen).not.toContain("Submit Live Score");
});

it("a judge reads that judging is closed while results are published", async () => {
  const p = { tenant: `warn${++n}` };
  const cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "completed", resultsPublished: true });
  const person = await verifiedUser(`p${n}@school.edu`);
  await makeRole(cycle, person.email, "judge", { userId: person.id });
  await makeApp(cycle, person.id, { status: "finalist" });
  actAs(person);
  const page = async () => {
    Object.assign(hooks, { slots: [], at: 0 });
    const props = findProps(await JudgePage({ params: Promise.resolve(p) }), "JudgeScoringClient")!;
    Object.assign(hooks, { slots: [], at: 0 });
    return JSON.stringify([...elements(JudgeScoringClient(props as never))].map((e) => e.props.children));
  };
  expect(await page()).toContain("judging is closed");
  await db.update(s.cycles).set({ resultsPublished: false }).where(eq(s.cycles.id, cycle.id));
  expect(await page()).not.toContain("judging is closed");
});
