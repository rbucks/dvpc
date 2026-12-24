import { Client } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import { PATCH as patchCycle } from "@/app/api/tenants/[tenant]/admin/cycles/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { POST as autoAssign } from "@/app/api/tenants/[tenant]/admin/screening/auto-assign/route";
import { PATCH as settings } from "@/app/api/tenants/[tenant]/admin/settings/route";
import { PATCH as saveApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { PUT as judge } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { PATCH as profile } from "@/app/api/account/profile/route";
import {
  call, db, eq, makeApp, makeCycle, makeRole, makeTenant, ownerPaths, s, signIn, signUp, verifiedUser,
} from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let p: { tenant: string };
let boss: User;
let lead: User;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeEach(async () => {
  slug = `locks${++n}`;
  p = { tenant: slug };
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "screening" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  lead = await verifiedUser(`lead${n}@student.edu`);
});

async function deadlocks() {
  // Postgres reports its counters with a delay.
  await db.$client.query("SELECT pg_stat_clear_snapshot()");
  const { rows } = await db.$client.query(
    "SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()"
  );
  return rows[0].n as number;
}
const settle = () => new Promise((r) => setTimeout(r, 1500));

async function screeners(count: number) {
  for (let i = 0; i < count; i++) {
    const u = await verifiedUser(`scr${n}-${i}@school.edu`);
    await makeRole(cycle, u.email, "screener", { userId: u.id });
  }
}
const award = (firstPlaceId: string | null = null) =>
  call(results, boss, p, {
    body: {
      cycleId: cycle.id, firstPlaceId, secondPlaceId: null, thirdPlaceId: null, peoplesChoiceId: null,
    },
  });
const order = (ids: string[]) =>
  call(finalists, boss, p, { body: { action: "set_pitch_order", order: ids } });

it.each(["saving awards", "saving pitch order"])("Auto-Assign does not deadlock with %s", async (what) => {
  await screeners(1);
  // Auto-Assign works through the entries as stored: the higher id first here.
  const high = await makeApp(cycle, lead.id, { id: `z${slug}`, status: "submitted" });
  const low = await makeApp(cycle, lead.id, { id: `a${slug}`, status: "submitted" });
  const holder = new Client(process.env.DATABASE_URL);
  await holder.connect();
  const waiting = (count: number) =>
    vi.waitFor(async () => {
      const { rowCount } = await db.$client.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      );
      expect(rowCount).toBeGreaterThanOrEqual(count);
    }, { timeout: 5000, interval: 10 });
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM applications WHERE id = $1 FOR UPDATE", [low.id]);
    const other = what === "saving awards" ? award() : order([low.id, high.id]);
    await waiting(1);
    const assign = call(autoAssign, boss, p, { method: "POST" });
    await waiting(2);
    await holder.query("COMMIT");
    expect((await other).status).toBe(200);
    expect((await assign).json).toMatchObject({ ok: true, createdCount: 2 });
  } finally {
    await holder.end();
  }
  const apps = await db.select().from(s.applications).where(eq(s.applications.cycleId, cycle.id));
  expect(apps.map((a) => a.status)).toEqual(["under_review", "under_review"]);
});

it("Auto-Assign skips an entry that was withdrawn meanwhile", async () => {
  await screeners(2);
  const stays = await makeApp(cycle, lead.id, { status: "submitted" });
  const leaves = await makeApp(cycle, lead.id, { status: "submitted" });
  const real = db.transaction.bind(db);
  vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
    await call(saveApp, lead, { ...p, id: leaves.id }, { method: "PATCH", body: { action: "withdraw" } });
    return real(fn);
  }) as never);
  const res = await call(autoAssign, boss, p, { method: "POST" });
  vi.restoreAllMocks();
  expect(res.json.createdCount).toBe(2);
  const rows = await db.select().from(s.screeningAssignments).where(eq(s.screeningAssignments.cycleId, cycle.id));
  expect(rows.map((r) => r.applicationId)).toEqual([stays.id, stays.id]);
});

it("two admins removing each other leave exactly one", async () => {
  for (let i = 0; i < 15; i++) {
    const pair = await Promise.all(
      ["x", "y"].map(async (k) => {
        const u = await verifiedUser(`${k}${i}-${slug}@school.edu`);
        const { json } = await call(roster.POST, boss, p, { body: { email: u.email, role: "admin" } });
        return { u, id: json.member.id as string };
      })
    );
    const [a, b] = pair;
    const remove = (by: User, id: string) =>
      call(roster.DELETE, by, p, { method: "DELETE", search: `?id=${id}` });
    const res = await Promise.all([remove(a.u, b.id), remove(b.u, a.id)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 403]);
    const left = await Promise.all(pair.map((x) => call(roster.GET, x.u, p)));
    expect(left.map((r) => r.status).sort()).toEqual([200, 403]);
  }
});

it("an admin being removed never keeps access by inviting or reactivating themselves", async () => {
  const kept: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const u = await verifiedUser(`leaver${i}-${slug}@school.edu`);
    const { json } = await call(roster.POST, boss, p, { body: { email: u.email, role: "admin" } });
    const id = json.member.id as string;
    const removed = i % 2 === 0;
    const lose = () =>
      removed
        ? call(roster.DELETE, boss, p, { method: "DELETE", search: `?id=${id}` })
        : call(roster.PATCH, boss, p, { method: "PATCH", body: { id, isActive: false } });
    const keep = () =>
      i % 4 < 2
        ? call(roster.POST, u, p, { body: { email: u.email, role: "admin" } })
        : call(roster.PATCH, u, p, { method: "PATCH", body: { id, isActive: true } });
    const pause = new Promise((r) => setTimeout(r, i % 8));
    const [lost, tried] = await Promise.all([
      i % 3 ? pause.then(lose) : lose(),
      i % 3 ? keep() : pause.then(keep),
    ]);
    seen.add(`${lost.status}/${tried.status}`);
    if ((await call(roster.GET, u, p)).status !== 403) kept.push(`${i}: ${lost.status}/${tried.status}`);
  }
  expect(kept).toEqual([]);
  // Both orders happened, so the loop really overlapped.
  expect([...seen].sort()).toEqual(["200/200", "200/201", "200/403"]);
}, 60_000);

it("ordinary work by many people at once has no deadlock and no error", async () => {
  await screeners(3);
  const start = await deadlocks();
  const superAdmin = await verifiedUser(`super${n}@platform.com`);
  await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, superAdmin.id));
  const judgeUser = await verifiedUser(`judge${n}@school.edu`);
  await makeRole(cycle, judgeUser.email, "judge", { userId: judgeUser.id });
  const next = await makeCycle(cycle.tenantId, { isActive: false, year: 2026 });
  await makeRole(next, boss.email, "admin", { userId: boss.id });
  const done: Record<string, number> = {};
  const bad: string[] = [];

  for (let round = 0; round < 20; round++) {
    const apps = [];
    for (let i = 0; i < 4; i++) {
      apps.push(await makeApp(cycle, lead.id, { status: i < 2 ? "finalist" : "submitted" }));
    }
    const ids = apps.map((a) => a.id);
    const helper = await signUp(`helper${round}-${slug}@school.edu`);
    const prove = await ownerPaths[Object.keys(ownerPaths)[round % 3]](helper.email);
    const member = (await call(roster.POST, boss, p, { body: { email: helper.email, role: "admin" } })).json.member;
    // Admin invites work only for the address they were sent to.
    const invitee = await signUp(`invitee${round}-${slug}@school.edu`);
    const invited = (await call(roster.POST, boss, p, { body: { email: invitee.email, role: "admin" } })).json.member;
    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, invitee.id));
    const scores = Object.fromEntries(cycle.finalRubric.map((c) => [c.key, 5]));
    const act = (body: unknown) => call(finalists, boss, p, { body });
    const jobs: Record<string, () => Promise<{ status: number }>> = {
      assign: () => call(autoAssign, boss, p, { method: "POST" }),
      awards: () => award(ids[0]),
      order: () => order([ids[1], ids[0], ids[3]]),
      status: () => act({ action: "set_status", applicationId: ids[3], status: "alternate" }),
      promote: () => act({ action: "promote_alternate", withdrawnApplicationId: ids[1] }),
      restore: () => act({ action: "restore", applicationId: ids[1] }),
      withdraw: () => call(saveApp, lead, { ...p, id: ids[1] }, { method: "PATCH", body: { action: "withdraw" } }),
      judge: () =>
        call(judge, judgeUser, { ...p, applicationId: ids[0] }, { method: "PUT", body: { scores, submit: true } }),
      invite: () => call(roster.POST, boss, p, { body: { email: helper.email, role: "admin" } }),
      deactivate: () =>
        call(roster.PATCH, boss, p, { method: "PATCH", body: { id: member.id, isActive: false } }),
      accept: () => call(accept, invitee, { token: invited.inviteToken }, { method: "POST" }),
      owner: () => prove(),
      signIn: () => signIn(boss.email),
      profile: () => call(profile as never, lead, {}, { method: "PATCH", body: { city: `City ${round}` } }),
      settings: () => call(settings, boss, p, { method: "PATCH", body: { shortName: `School ${round}` } }),
      domain: () =>
        call(settings, superAdmin, p, { method: "PATCH", body: { customDomain: `r${round}.example.edu` } }),
      cycle: () =>
        call(patchCycle, boss, p, { method: "PATCH", body: { cycleId: cycle.id, isActive: true } }),
      otherCycle: () =>
        call(patchCycle, boss, p, { method: "PATCH", body: { cycleId: next.id, isActive: true } }),
    };
    const names = Object.keys(jobs);
    const turned = [...names.slice(round % names.length), ...names.slice(0, round % names.length)];
    await Promise.all(
      turned.map(async (name) => {
        try {
          const { status } = await jobs[name]();
          done[`${name} ${status}`] = (done[`${name} ${status}`] ?? 0) + 1;
          if (status >= 500) bad.push(`${name} ${status}`);
        } catch (error) {
          bad.push(`${name}: ${(error as Error).message} ${String((error as Error).cause ?? "")}`);
        }
      })
    );
    await call(patchCycle, superAdmin, p, { method: "PATCH", body: { cycleId: cycle.id, isActive: true } });
    await db.delete(s.applications).where(eq(s.applications.cycleId, cycle.id));
  }
  await settle();
  console.log("[mixed work]", JSON.stringify(done));
  expect(bad).toEqual([]);
  expect((await deadlocks()) - start).toBe(0);
  // Each kind of work succeeded at least once, so the locks were really taken.
  const ok = new Set(Object.keys(done).filter((k) => / (200|201|302)$/.test(k)).map((k) => k.split(" ")[0]));
  const expected = "assign awards order status promote restore withdraw judge invite deactivate accept owner signIn profile settings domain cycle otherCycle";
  expect(expected.split(" ").filter((k) => !ok.has(k))).toEqual([]);
  const { pool } = await import("@/db");
  expect(pool.options.max).toBe(5);
}, 90_000);
