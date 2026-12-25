import fs from "fs/promises";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as upload } from "@/app/api/uploads/[...key]/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { POST as judgeRecuse } from "@/app/api/tenants/[tenant]/judging/[applicationId]/recuse/route";
import { GET as screening } from "@/app/api/tenants/[tenant]/screening/route";
import { POST as screenerRecuse } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/recuse/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import JudgePage from "@/app/[tenant]/judge/page";
import ScreenPage from "@/app/[tenant]/screen/page";
import { newId } from "@/lib/id";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import {
  actAs, call, db, eq, makeApp, makeCycle, makeRole, makeTenant, renderedText, s, verifiedUser,
} from "./helpers";

type User = { id: string; email: string; cookie: string };
type Kind = "initial" | "final";
let n = 0;
let slug: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let boss: User;
let lead: User;
let person: User;
let teams: Awaited<ReturnType<typeof makeApp>>[];
const p = () => ({ tenant: slug });
const external = (i: number) => `https://slides.example/${slug}-${i}`;
const url = (i: number, kind: Kind) => `/api/uploads/${slug}/${i}-${kind}.pdf`;

beforeEach(async () => {
  slug = `recdeck${++n}`;
  cycle = await makeCycle((await makeTenant(slug)).id, { phase: "final" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  lead = await verifiedUser(`lead${n}@school.edu`);
  person = await verifiedUser(`person${n}@school.edu`);
  await fs.mkdir(path.join(LOCAL_UPLOAD_ROOT, slug), { recursive: true });
  teams = [];
  for (const i of [0, 1]) {
    for (const kind of ["initial", "final"]) {
      await fs.writeFile(path.join(LOCAL_UPLOAD_ROOT, slug, `${i}-${kind}.pdf`), "%PDF-");
    }
    teams.push(await makeApp(cycle, lead.id, {
      status: "finalist", initialDeckUrl: url(i, "initial"), finalDeckUrl: url(i, "final"), externalDeckUrl: external(i),
    }));
  }
});
afterAll(async () => {
  for (let i = 1; i <= n; i++) await fs.rm(path.join(LOCAL_UPLOAD_ROOT, `recdeck${i}`), { recursive: true, force: true });
});

const open = async (who: User, i: number, kind: Kind) =>
  (await call(upload, who, { key: url(i, kind).split("/").slice(3) })).status;
const opens = async (who: User, i: number) => [await open(who, i, "initial"), await open(who, i, "final")];
/** Everything the person's own pages and lists send them. */
const shown = async (role: "judge" | "screener") => {
  actAs(person);
  const page = role === "judge" ? JudgePage : ScreenPage;
  const html = renderedText(await page({ params: Promise.resolve(p()) }));
  return html + (await call(role === "judge" ? judging : screening, person, p())).text;
};
const join = (role: "judge" | "screener") => makeRole(cycle, person.email, role, { userId: person.id });
const assign = async (i: number) => {
  const id = newId("sa");
  await db.insert(s.screeningAssignments).values({
    id, tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: teams[i].id, screenerUserId: person.id,
  });
  return id;
};
const recuseAs = {
  screener: async () =>
    expect((await call(screenerRecuse, person, { ...p(), assignmentId: await assign(0) }, { body: { reason: "conflict" } })).status).toBe(200),
  judge: async () =>
    expect((await call(judgeRecuse, person, { ...p(), applicationId: teams[0].id }, { body: { reason: "conflict" } })).status).toBe(200),
};

describe.each(["screener", "judge"] as const)("a %s who recuses", (role) => {
  it("cannot open either deck, even with the address they already had, and no longer gets it", async () => {
    await join(role);
    if (role === "screener") {
      const id = await assign(0);
      await assign(1);
      expect(await opens(person, 0)).toEqual([200, 200]);
      expect(await shown(role)).toContain(url(0, "initial"));
      await call(screenerRecuse, person, { ...p(), assignmentId: id }, { body: { reason: "conflict" } });
    } else {
      expect(await open(person, 0, "final")).toBe(200);
      expect(await shown(role)).toContain(url(0, "final"));
      await recuseAs.judge();
    }
    expect(await opens(person, 0)).toEqual([403, 403]);
    const after = await shown(role);
    for (const address of [url(0, "initial"), url(0, "final"), external(0)]) expect(after).not.toContain(address);
    // The other team is unaffected.
    expect(await open(person, 1, role === "judge" ? "final" : "initial")).toBe(200);
    expect(after).toContain(url(1, role === "judge" ? "final" : "initial"));
    expect(after).toContain(external(1));
  });

  it("is also kept out in the other role, before or after getting it", async () => {
    await join(role);
    await recuseAs[role]();
    const other = role === "judge" ? "screener" : "judge";
    await join(other);
    if (other === "screener") await assign(0);
    expect(await opens(person, 0)).toEqual([403, 403]);
    const after = await shown(other);
    for (const address of [url(0, "initial"), url(0, "final"), external(0)]) expect(after).not.toContain(address);
  });

  it("is still kept out after being removed and invited again", async () => {
    const entry = await join(role);
    await recuseAs[role]();
    await call(roster.DELETE, boss, p(), { method: "DELETE", search: `?id=${entry.id}` });
    await call(roster.POST, boss, p(), { body: { email: person.email, role } });
    expect(await opens(person, 0)).toEqual([403, 403]);
  });

  it("is kept out of a deck the team replaces later", async () => {
    await join(role);
    await recuseAs[role]();
    await fs.writeFile(path.join(LOCAL_UPLOAD_ROOT, slug, "new.pdf"), "%PDF-");
    await db.update(s.applications).set({ finalDeckUrl: null, initialDeckUrl: `/api/uploads/${slug}/new.pdf` })
      .where(eq(s.applications.id, teams[0].id));
    expect((await call(upload, person, { key: [slug, "new.pdf"] })).status).toBe(403);
  });
});

it("control: the owner, an organizer and other panelists still open the deck", async () => {
  await join("judge");
  await recuseAs.judge();
  const colleague = await verifiedUser(`colleague${n}@school.edu`);
  await makeRole(cycle, colleague.email, "judge", { userId: colleague.id });
  expect(await opens(lead, 0)).toEqual([200, 200]);
  expect(await opens(boss, 0)).toEqual([200, 200]);
  expect(await open(colleague, 0, "final")).toBe(200);
});
