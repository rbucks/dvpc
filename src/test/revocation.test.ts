import fs from "fs/promises";
import path from "path";
import { and } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  actAs, call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser,
} from "./helpers";
import { newId } from "@/lib/id";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { POST as acceptInvite } from "@/app/api/invites/[token]/accept/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import * as cyclesRoute from "@/app/api/tenants/[tenant]/admin/cycles/route";
import * as settings from "@/app/api/tenants/[tenant]/admin/settings/route";
import { GET as messages } from "@/app/api/tenants/[tenant]/admin/messages/route";
import { GET as adminApps } from "@/app/api/tenants/[tenant]/admin/applications/route";
import { PUT as score } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/route";
import { POST as recuse } from "@/app/api/tenants/[tenant]/screening/[assignmentId]/recuse/route";
import { GET as screening } from "@/app/api/tenants/[tenant]/screening/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { PUT as judge } from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import { GET as upload } from "@/app/api/uploads/[...key]/route";

type User = Awaited<ReturnType<typeof verifiedUser>>;
type Role = "admin" | "judge" | "screener";
let n = 0;
let slug: string;
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let boss: User;

beforeEach(async () => {
  slug = `rev-${++n}`;
  tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "screening" });
  boss = await verifiedUser(`boss${n}@school.edu`);
  await db.insert(s.tenantMemberships).values({
    id: newId("tm"), tenantId: tenant.id, userId: boss.id, role: "tenant_admin",
  });
});

const p = () => ({ tenant: slug });
const invite = async (email: string, role: Role) =>
  (await call(roster.POST, boss, p(), { body: { email, role } })).json.member as
    typeof s.cycleRoles.$inferSelect;
const accept = (user: User, token: string) =>
  call(acceptInvite, user, { token }, { method: "POST" });
const remove = (id: string, by = boss) =>
  call(roster.DELETE, by, p(), { method: "DELETE", search: `?id=${id}` });
const setActive = (id: string, isActive: boolean, by = boss) =>
  call(roster.PATCH, by, p(), { method: "PATCH", body: { id, isActive } });

async function roles(user: User, cycleId?: string, tenantId = tenant.id) {
  actAs(user);
  return getTenantUserRoles((await getCurrentUser())!, tenantId, cycleId);
}

async function adminStatuses(user: User) {
  const list = [
    await call(roster.GET, user, p()),
    await call(roster.POST, user, p(), { body: { email: "x@y.edu", role: "judge" } }),
    await call(roster.PATCH, user, p(), { method: "PATCH", body: { id: "none", isActive: true } }),
    await call(roster.DELETE, user, p(), { method: "DELETE", search: "?id=none" }),
    await call(cyclesRoute.GET, user, p()),
    await call(cyclesRoute.POST, user, p(), { body: { year: 2030, slug: newId().slice(0, 8), title: "New" } }),
    await call(cyclesRoute.PATCH, user, p(), { method: "PATCH", body: { cycleId: cycle.id, venue: "Hacked" } }),
    await call(settings.PATCH, user, p(), { method: "PATCH", body: { shortName: "Hacked" } }),
    await call(messages, user, p()),
    await call(adminApps, user, p()),
  ];
  return list.map((r) => r.status);
}

/** Every way an admin role can have been picked up before it is taken away. */
const joinWays: Record<string, (email: string) => Promise<{ user: User; row: typeof s.cycleRoles.$inferSelect }>> = {
  "accepted the invite": async (email) => {
    const row = await invite(email, "admin");
    const user = await verifiedUser(email);
    await accept(user, row.inviteToken!);
    return { user, row };
  },
  "was linked on first page load": async (email) => {
    const row = await invite(email, "admin");
    const user = await verifiedUser(email);
    await roles(user);
    return { user, row };
  },
  "already had an account when invited": async (email) => {
    const user = await verifiedUser(email);
    return { user, row: await invite(email, "admin") };
  },
};

describe("finding 3: admins", () => {
  for (const [how, join] of Object.entries(joinWays)) {
    for (const action of ["removed", "deactivated"] as const) {
      it(`${action} admin who ${how} loses every admin route`, async () => {
        const { user, row } = await join(`co${n}@school.edu`);
        expect((await roles(user)).isAdmin).toBe(true);

        if (action === "removed") await remove(row.id);
        else await setActive(row.id, false);

        expect(await adminStatuses(user)).toEqual(Array(10).fill(403));
        const old = await accept(user, row.inviteToken!);
        expect(old.status).toBe(action === "removed" ? 404 : 410);
        expect((await roles(user)).isAdmin).toBe(false);
      });
    }
  }

  it("a new invite brings a removed or deactivated admin back", async () => {
    const { user, row } = await joinWays["accepted the invite"](`back${n}@school.edu`);
    await setActive(row.id, false);
    const again = await invite(user.email, "admin");
    expect(again.inviteToken).not.toBe(row.inviteToken);
    expect((await accept(user, again.inviteToken!)).status).toBe(200);
    expect((await roles(user)).isTenantAdmin).toBe(true);

    await remove(again.id);
    expect((await roles(user)).isAdmin).toBe(false);
    const third = await invite(user.email, "admin");
    await accept(user, third.inviteToken!);
    expect((await roles(user)).isTenantAdmin).toBe(true);
  });

  it("Reactivate restores an admin", async () => {
    const { user, row } = await joinWays["accepted the invite"](`re${n}@school.edu`);
    await setActive(row.id, false);
    await setActive(row.id, true);
    expect((await roles(user)).isTenantAdmin).toBe(true);
  });

  it("keeps roles in other cycles and schools, without letting them reach this one", async () => {
    const past = await makeCycle(tenant.id, { isActive: false, year: 2026, phase: "completed" });
    const otherTenant = await makeTenant(`${slug}-other`);
    const otherCycle = await makeCycle(otherTenant.id);
    const { user, row } = await joinWays["accepted the invite"](`multi${n}@school.edu`);
    const pastRow = await makeRole(past, user.email, "admin", { userId: user.id, acceptedAt: new Date() });
    await makeRole(cycle, user.email, "judge", { userId: user.id });
    await db.insert(s.tenantMemberships).values({
      id: newId("tm"), tenantId: otherTenant.id, userId: user.id, role: "tenant_admin",
    });
    await makeRole(otherCycle, user.email, "admin", { userId: user.id });

    await setActive(row.id, false);

    expect((await roles(user, past.id)).isAdmin).toBe(true);
    expect((await roles(user, cycle.id))).toMatchObject({ isAdmin: false, isJudge: true });
    expect((await roles(user, otherCycle.id, otherTenant.id)).isTenantAdmin).toBe(true);
    // The old role must not be a way back into the current cycle or school settings.
    expect(await adminStatuses(user)).toEqual(Array(10).fill(403));
    expect((await setActive(row.id, true, user)).status).toBe(403);
    expect((await accept(user, pastRow.inviteToken!)).status).toBe(200);
    expect((await call(cyclesRoute.PATCH, user, p(), {
      method: "PATCH", body: { cycleId: past.id, isActive: true },
    })).status).toBe(403);
    expect((await roles(user, cycle.id)).isAdmin).toBe(false);
  });

  it("an unused invite to a past cycle does not restore school-wide admin", async () => {
    const past = await makeCycle(tenant.id, { isActive: false, year: 2026 });
    const { user, row } = await joinWays["accepted the invite"](`stale${n}@school.edu`);
    await remove(row.id);
    const stale = await makeRole(past, `alias${n}@school.edu`, "admin");
    await accept(user, stale.inviteToken!);
    const auto = await makeRole(past, user.email, "admin");
    expect((await roles(user, cycle.id)).isAdmin).toBe(false);
    expect((await roles(user, past.id)).isAdmin).toBe(true);
    expect(auto.id).toBeTruthy();
  });

  it("does not link a deactivated pending invite", async () => {
    const row = await invite(`pend${n}@school.edu`, "admin");
    await setActive(row.id, false);
    const user = await verifiedUser(`pend${n}@school.edu`);
    expect((await roles(user)).isAdmin).toBe(false);
    expect((await accept(user, row.inviteToken!)).status).toBe(410);
    const m = await db.select().from(s.tenantMemberships).where(eq(s.tenantMemberships.userId, user.id));
    expect(m).toEqual([]);
  });

  it("removing someone as a judge leaves their admin role alone", async () => {
    const { user } = await joinWays["accepted the invite"](`both${n}@school.edu`);
    const judgeRow = await invite(user.email, "judge");
    await remove(judgeRow.id);
    expect(await roles(user)).toMatchObject({ isTenantAdmin: true, isJudge: false });
  });
});

describe("finding 3: screeners and judges", () => {
  async function panel(role: Role) {
    const user = await verifiedUser(`${role}${n}@school.edu`);
    const row = await invite(user.email, role);
    const lead = await verifiedUser(`lead${n}@school.edu`);
    const key = `${slug}/deck.pdf`;
    const app = await makeApp(cycle, lead.id, {
      status: role === "judge" ? "finalist" : "under_review",
      initialDeckUrl: `/api/uploads/${key}`,
    });
    const file = path.join(LOCAL_UPLOAD_ROOT, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "%PDF-");
    const readDeck = async () =>
      (await call(upload, user, { key: key.split("/") })).status;
    const cleanup = () => fs.rm(path.dirname(file), { recursive: true, force: true });
    return { user, row, app, readDeck, cleanup };
  }

  for (const action of ["removed", "deactivated"] as const) {
    it(`${action} screener cannot score, recuse, list or open decks`, async () => {
      const { user, row, app, readDeck, cleanup } = await panel("screener");
      try {
        const assignmentId = newId("sa");
        await db.insert(s.screeningAssignments).values({
          id: assignmentId, tenantId: tenant.id, cycleId: cycle.id,
          applicationId: app.id, screenerUserId: user.id,
        });
        const sp = { tenant: slug, assignmentId };
        const save = () => call(score, user, sp, { method: "PUT", body: { scores: {}, notes: "x" } });
        expect((await save()).status).toBe(200);
        expect(await readDeck()).toBe(200);

        if (action === "removed") await remove(row.id);
        else await setActive(row.id, false);

        expect((await save()).status).toBe(403);
        expect((await call(recuse, user, sp, { body: { reason: "conflict" } })).status).toBe(403);
        expect((await call(screening, user, p())).status).toBe(403);
        expect(await readDeck()).toBe(403);
        expect((await accept(user, row.inviteToken!)).status).not.toBe(200);
        expect((await save()).status).toBe(403);
        const kept = await db.select().from(s.screeningScores)
          .where(eq(s.screeningScores.assignmentId, assignmentId));
        expect(kept).toHaveLength(1);

        const again = await invite(user.email, "screener");
        await accept(user, again.inviteToken!);
        expect((await save()).status).toBe(200);
      } finally {
        await cleanup();
      }
    });

    it(`${action} judge cannot score, list or open decks`, async () => {
      const { user, row, app, readDeck, cleanup } = await panel("judge");
      try {
        const jp = { tenant: slug, applicationId: app.id };
        const save = () => call(judge, user, jp, { method: "PUT", body: { scores: {} } });
        expect((await save()).status).toBe(200);
        expect(await readDeck()).toBe(200);
        if (action === "removed") await remove(row.id);
        else await setActive(row.id, false);
        expect((await save()).status).toBe(403);
        expect((await call(judging, user, p())).status).toBe(403);
        expect(await readDeck()).toBe(403);
        expect((await accept(user, row.inviteToken!)).status).not.toBe(200);
        expect((await save()).status).toBe(403);
      } finally {
        await cleanup();
      }
    });
  }

  it("a screener in one cycle cannot use an assignment from a cycle they left", async () => {
    const { user, row, app, cleanup } = await panel("screener");
    await cleanup();
    const other = await makeCycle(tenant.id, { isActive: false, year: 2026 });
    await makeRole(other, user.email, "screener", { userId: user.id });
    const assignmentId = newId("sa");
    await db.insert(s.screeningAssignments).values({
      id: assignmentId, tenantId: tenant.id, cycleId: cycle.id,
      applicationId: app.id, screenerUserId: user.id,
    });
    await remove(row.id);
    const res = await call(score, user, { tenant: slug, assignmentId }, {
      method: "PUT", body: { scores: {} },
    });
    expect(res.status).toBe(403);
    const left = await db.select().from(s.cycleRoles).where(and(
      eq(s.cycleRoles.userId, user.id), eq(s.cycleRoles.cycleId, other.id)));
    expect(left).toHaveLength(1);
  });
});

describe("finding 3: admins carried over from an earlier cycle", () => {
  it("can be removed by inviting them to the current cycle and removing that entry", async () => {
    const user = await verifiedUser(`carried${n}@school.edu`);
    const first = await invite(user.email, "admin");
    await accept(user, first.inviteToken!);
    await call(cyclesRoute.POST, boss, p(), {
      body: { year: 2028, slug: "2028", title: "Next", makeActive: true },
    });
    expect((await call(roster.GET, user, p())).status).toBe(200);

    const entry = await invite(user.email, "admin");
    await remove(entry.id);
    expect(await adminStatuses(user)).toEqual(Array(10).fill(403));
  });
});
