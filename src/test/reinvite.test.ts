import { beforeEach, describe, expect, it } from "vitest";
import { actAs, call, db, eq, makeCycle, makeRole, makeTenant, s, signUp, verifiedUser } from "./helpers";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";

type User = { id: string; email: string; cookie: string };
type Role = "admin" | "judge" | "screener";
let n = 0;
let slug: string;
let tenantId: string;
let cycleId: string;
let boss: User;
const p = () => ({ tenant: slug });

beforeEach(async () => {
  slug = `again${++n}`;
  tenantId = (await makeTenant(slug)).id;
  const cycle = await makeCycle(tenantId);
  cycleId = cycle.id;
  boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
});

const invite = async (email: string, role: Role) =>
  (await call(roster.POST, boss, p(), { body: { email, role } })).json.member as
    typeof s.cycleRoles.$inferSelect;
const take = async (user: User, token: string | null) =>
  (await call(accept, user, { token: token! }, { method: "POST" })).status;
const setActive = (id: string, isActive: boolean) =>
  call(roster.PATCH, boss, p(), { method: "PATCH", body: { id, isActive } });

async function has(user: User, role: Role) {
  actAs(user);
  const r = await getTenantUserRoles((await getCurrentUser())!, tenantId, cycleId);
  const memberships = await db.select().from(s.tenantMemberships)
    .where(eq(s.tenantMemberships.userId, user.id));
  return {
    role: { admin: r.isAdmin, judge: r.isJudge, screener: r.isScreener }[role],
    membership: memberships.length > 0,
  };
}
const none = { role: false, membership: false };
const full = (role: Role) => ({ role: true, membership: role === "admin" });

// An admin invite cannot be accepted from another address; admin-invites.test.ts covers it.
describe.each<Role>(["judge", "screener"])("inviting an address again: %s", (role) => {
  it("does not restore another account that had accepted, and the new link works for the invitee", async () => {
    const address = `a${n}@school.edu`;
    const wrong = await verifiedUser(`b${n}@mail.com`);
    const first = await invite(address, role);
    expect(await take(wrong, first.inviteToken)).toBe(200);
    expect(await has(wrong, role)).toEqual(full(role));
    await setActive(first.id, false);

    const again = await invite(address, role);
    expect(await has(wrong, role)).toEqual(none);
    expect(again).toMatchObject({ userId: null, acceptedAt: null, isActive: true });

    const invitee = await verifiedUser(address);
    expect(await take(invitee, again.inviteToken)).toBe(200);
    expect(await has(invitee, role)).toEqual(full(role));
    expect(await has(wrong, role)).toEqual(none);
  });

  it("lets someone who used another address back in through the new link", async () => {
    const person = await verifiedUser(`personal${n}@mail.com`);
    const first = await invite(`work${n}@school.edu`, role);
    await take(person, first.inviteToken);
    await setActive(first.id, false);
    const again = await invite(`work${n}@school.edu`, role);
    expect(await take(person, first.inviteToken)).toBe(404);
    expect(await take(person, again.inviteToken)).toBe(200);
    expect(await has(person, role)).toEqual(full(role));
  });

  it("changes nothing for someone who is still active", async () => {
    const person = await verifiedUser(`personal${n}@mail.com`);
    const first = await invite(`work${n}@school.edu`, role);
    await take(person, first.inviteToken);
    expect((await invite(`work${n}@school.edu`, role)).userId).toBe(person.id);
    expect(await has(person, role)).toEqual(full(role));
  });
});

describe.each<Role>(["admin", "judge", "screener"])("inviting an address again: %s", (role) => {
  it("goes straight to the invitee if they already have a verified account", async () => {
    const invitee = await verifiedUser(`a${n}@school.edu`);
    const wrong = await verifiedUser(`b${n}@mail.com`);
    await makeRole({ id: cycleId, tenantId }, invitee.email, role, {
      userId: wrong.id, acceptedAt: new Date(), isActive: false,
    });
    expect((await invite(invitee.email, role)).userId).toBe(invitee.id);
    expect(await has(invitee, role)).toEqual(full(role));
    expect(await has(wrong, role)).toEqual(none);
  });

  it("does not hand the entry to an unverified account with that address", async () => {
    const squatter = await signUp(`a${n}@school.edu`);
    const wrong = await verifiedUser(`b${n}@mail.com`);
    await makeRole({ id: cycleId, tenantId }, squatter.email, role, {
      userId: wrong.id, acceptedAt: new Date(), isActive: false,
    });
    expect((await invite(squatter.email, role)).userId).toBeNull();
    expect(await has(squatter, role)).toEqual(none);
    expect(await has(wrong, role)).toEqual(none);
  });

  it("restores the right person at once", async () => {
    const invitee = await verifiedUser(`a${n}@school.edu`);
    const first = await invite(invitee.email, role);
    await setActive(first.id, false);
    expect(await has(invitee, role)).toEqual(none);
    await invite(invitee.email, role);
    expect(await has(invitee, role)).toEqual(full(role));
  });
});
