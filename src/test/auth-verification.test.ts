import { describe, expect, it } from "vitest";
import {
  actAs, authRequest, call, cookieFrom, db, eq, lastLink, makeCycle, makeRole,
  makeTenant, PASSWORD, s, signIn, signUp,
} from "./helpers";
import { grantSeedAdmin } from "@/db/seed-admin";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { POST as acceptInvite } from "@/app/api/invites/[token]/accept/route";
import { GET as listTenants } from "@/app/api/platform/tenants/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { POST as inviteToRoster } from "@/app/api/tenants/[tenant]/admin/roster/route";

async function rolesFor(user: { cookie: string }, tenantId: string) {
  actAs(user);
  const me = await getCurrentUser();
  return me ? getTenantUserRoles(me, tenantId) : null;
}

let n = 0;
async function school() {
  const slug = `school-${++n}`;
  const tenant = await makeTenant(slug);
  const cycle = await makeCycle(tenant.id);
  return { slug, tenant, cycle };
}

const OWNER_PASSWORD = "the-owner-chose-this";

describe("finding 1: roles need a verified address", () => {
  it("gives a stranger who signs up with an invited address nothing", async () => {
    const { slug, tenant, cycle } = await school();
    await makeRole(cycle, "judge1@school.edu", "judge");
    await makeRole(cycle, "judge1@school.edu", "admin");
    const stranger = await signUp("judge1@school.edu");

    const roles = await rolesFor(stranger, tenant.id);
    expect(roles).toMatchObject({ isAdmin: false, isJudge: false });
    expect((await call(judging, stranger, { tenant: slug })).status).toBe(403);
    const memberships = await db.select().from(s.tenantMemberships)
      .where(eq(s.tenantMemberships.userId, stranger.id));
    expect(memberships).toEqual([]);
    const bound = await db.select().from(s.cycleRoles)
      .where(eq(s.cycleRoles.userId, stranger.id));
    expect(bound).toEqual([]);
  });

  it("does not attach a new invite to an account that is still unverified", async () => {
    const { slug, tenant, cycle } = await school();
    const admin = await signUp(`org${n}@school.edu`);
    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, admin.id));
    await makeRole(cycle, admin.email, "admin");
    const squatter = await signUp(`future${n}@school.edu`);

    const res = await call(inviteToRoster, admin, { tenant: slug }, {
      body: { email: squatter.email, role: "judge" },
    });
    expect(res.status).toBe(201);
    expect(res.json.member.userId).toBeNull();
    expect((await rolesFor(squatter, tenant.id))?.isJudge).toBe(false);
  });

  it("refuses to accept an invite token from an unverified account", async () => {
    const { cycle } = await school();
    const invite = await makeRole(cycle, `tok${n}@school.edu`, "admin");
    const u = await signUp(`tok${n}@school.edu`);
    const res = await call(acceptInvite, u, { token: invite.inviteToken! }, { method: "POST" });
    expect(res.status).toBe(403);
    expect(res.json.code).toBe("EMAIL_VERIFICATION_REQUIRED");
  });

  it("ignores roles, memberships and super-admin already attached to an unverified account", async () => {
    const { tenant, cycle } = await school();
    const u = await signUp(`legacy${n}@school.edu`);
    await makeRole(cycle, u.email, "screener", { userId: u.id, acceptedAt: new Date() });
    await db.insert(s.tenantMemberships).values({
      id: `tm_legacy${n}`, tenantId: tenant.id, userId: u.id, role: "tenant_admin",
    });
    await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, u.id));

    expect(await rolesFor(u, tenant.id)).toMatchObject({
      isSuperAdmin: false, isTenantAdmin: false, isAdmin: false, isScreener: false,
    });
    expect((await call(listTenants as never, u, {})).status).toBe(403);
  });
});

describe("finding 1: credentials from before verification stop working", () => {
  async function squat() {
    const { tenant, cycle } = await school();
    const email = `owner${n}@school.edu`;
    await makeRole(cycle, email, "judge");
    const attacker = await signUp(email);
    return { tenant, email, attacker };
  }

  async function expectAttackerLockedOut(
    ctx: Awaited<ReturnType<typeof squat>>
  ) {
    actAs(ctx.attacker);
    expect(await getCurrentUser()).toBeNull();
    expect((await signIn(ctx.email)).status).toBe(401);
  }

  it("verification link opened by the owner in their own browser", async () => {
    const ctx = await squat();
    const res = await authRequest(lastLink(ctx.email));
    expect(res.status).toBe(302);
    const owner = { cookie: cookieFrom(res) };
    expect((await rolesFor(owner, ctx.tenant.id))?.isJudge).toBe(true);
    await expectAttackerLockedOut(ctx);
  });

  it("magic link", async () => {
    const ctx = await squat();
    await authRequest("/sign-in/magic-link", { body: { email: ctx.email, callbackURL: "/" } });
    const res = await authRequest(lastLink(ctx.email));
    const owner = { cookie: cookieFrom(res) };
    expect((await rolesFor(owner, ctx.tenant.id))?.isJudge).toBe(true);
    await expectAttackerLockedOut(ctx);
  });

  it("password reset", async () => {
    const ctx = await squat();
    await authRequest("/request-password-reset", {
      body: { email: ctx.email, redirectTo: "/reset-password" },
    });
    const token = new URL(lastLink(ctx.email)).pathname.split("/").pop();
    const reset = await authRequest("/reset-password", {
      body: { token, newPassword: OWNER_PASSWORD },
    });
    expect(reset.status).toBe(200);
    const owner = await signIn(ctx.email, OWNER_PASSWORD);
    expect((await rolesFor(owner, ctx.tenant.id))?.isJudge).toBe(true);
    await expectAttackerLockedOut(ctx);
  });

  it("another account's session in the clicking browser does not keep the old password", async () => {
    const ctx = await squat();
    const link = lastLink(ctx.email);
    const other = await signUp(`other${n}@school.edu`);
    await authRequest(link, { cookie: other.cookie });
    await expectAttackerLockedOut(ctx);
  });

  it("a forged session cookie does not keep the old password", async () => {
    const ctx = await squat();
    const [sess] = await db.select().from(s.session)
      .where(eq(s.session.userId, ctx.attacker.id));
    await authRequest(lastLink(ctx.email), {
      cookie: `__Secure-better-auth.session_token=${sess.token}.forged`,
    });
    await expectAttackerLockedOut(ctx);
  });
});

describe("finding 1: a real invitee still gets in", () => {
  it("signs up, verifies in the same browser, keeps their password, and accepts", async () => {
    const { tenant, cycle } = await school();
    const email = `invitee${n}@school.edu`;
    const invite = await makeRole(cycle, email, "admin");
    const me = await signUp(email);
    await authRequest(lastLink(email), { cookie: me.cookie });

    const res = await call(acceptInvite, me, { token: invite.inviteToken! }, { method: "POST" });
    expect(res.status).toBe(200);
    expect((await rolesFor(me, tenant.id))?.isAdmin).toBe(true);
    expect((await signIn(email, PASSWORD)).status).toBe(200);
  });

  it("can accept an invite sent to a different address than their verified account", async () => {
    const { tenant, cycle } = await school();
    const invite = await makeRole(cycle, `work${n}@school.edu`, "judge");
    const me = await signUp(`personal${n}@mail.com`);
    await authRequest(lastLink(me.email), { cookie: me.cookie });
    const res = await call(acceptInvite, me, { token: invite.inviteToken! }, { method: "POST" });
    expect(res.status).toBe(200);
    expect((await rolesFor(me, tenant.id))?.isJudge).toBe(true);
  });
});

describe("finding 1: seeded super-admin address", () => {
  it("is not granted to an account that has not verified it", async () => {
    await makeTenant("4cd");
    const squatter = await signUp("seed-admin@school.edu");
    expect(await grantSeedAdmin("Seed-Admin@school.edu")).toBe("unverified");
    const [row] = await db.select().from(s.user).where(eq(s.user.id, squatter.id));
    expect(row.isSuperAdmin).toBe(false);

    const res = await authRequest(lastLink(squatter.email));
    expect(await grantSeedAdmin("seed-admin@school.edu")).toBe("granted");
    actAs({ cookie: cookieFrom(res) });
    expect((await getCurrentUser())?.isSuperAdmin).toBe(true);
    actAs(squatter);
    expect(await getCurrentUser()).toBeNull();
  });
});
