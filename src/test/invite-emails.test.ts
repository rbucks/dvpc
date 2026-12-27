import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { POST as inviteAgain } from "@/app/api/tenants/[tenant]/admin/roster/email/route";
import { inviteEmailProblem } from "@/components/AdminConsoleClient";
import {
  call, db, eq, makeCycle, makeRole, makeTenant, s, testState, verifiedUser,
} from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let email: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let admin: User;
let second: User;
const p = () => ({ tenant: slug });

beforeEach(async () => {
  slug = `invmail${++n}`;
  email = `guest@${slug}.edu`;
  cycle = await makeCycle((await makeTenant(slug)).id);
  [admin, second] = [await verifiedUser(`one@${slug}.edu`), await verifiedUser(`two@${slug}.edu`)];
  for (const u of [admin, second]) await makeRole(cycle, u.email, "admin", { userId: u.id });
  testState.outbox.length = 0;
  testState.emailKeys.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const invite = (role = "judge") => call(roster.POST, admin, p(), { body: { email, role } });
const entry = async () =>
  (await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, email)))[0];
const again = async (by = admin, more = {}) =>
  call(inviteAgain, by, p(), { body: { id: (await entry()).id, ...more } });
const listed = async () =>
  (await call(roster.GET, admin, p())).json.roster.find(
    (m: { invitedEmail: string }) => m.invitedEmail === email
  );
async function failedInvite(role = "judge") {
  testState.emailMode = "error";
  const res = await invite(role);
  expect(res.json.email).toBe("failed");
  testState.emailMode = "ok";
  return res;
}

describe("sending an invite's email again", () => {
  it("uses the same entry and link, and stops once it went out", async () => {
    await failedInvite();
    const before = await entry();
    expect((await listed()).emailState).toBe("failed");

    const res = await again();
    expect(res.status).toBe(200);
    expect(res.json.email).toBe("sent");
    expect(testState.outbox[1]).toEqual(testState.outbox[0]);
    // A clear refusal did not use the key up, and the service would repeat its refusal.
    expect(testState.emailKeys[1]).not.toBe(testState.emailKeys[0]);
    expect({ ...(await entry()), inviteEmail: null }).toEqual({ ...before, inviteEmail: null });
    expect((await listed()).emailState).toBe("sent");

    for (const more of [{}, { evenIfUnknown: true }]) {
      const extra = await again(admin, more);
      expect([extra.status, extra.json.code]).toEqual([409, "EMAIL_ALREADY_SENT"]);
    }
    expect(testState.outbox).toHaveLength(2);
    expect(await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, email)))
      .toHaveLength(1);
  });

  it("goes out once when two organizers click at the same time", async () => {
    await failedInvite();
    let open!: () => void;
    testState.emailGate = new Promise((r) => (open = r));
    const both = Promise.all([again(admin), again(second), again(admin)]);
    setTimeout(open, 300);
    expect((await both).map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(testState.outbox).toHaveLength(2);
  });

  it("asks first after a lost reply, and keeps the key so the service sends only one", async () => {
    testState.emailMode = "throw";
    expect((await invite()).json.email).toBe("unknown");
    testState.emailMode = "ok";
    expect((await again()).json.code).toBe("EMAIL_UNCONFIRMED");
    expect(testState.outbox).toHaveLength(1);
    expect((await again(admin, { evenIfUnknown: true })).json.email).toBe("sent");
    expect(testState.emailKeys[0]).toBeTruthy();
    expect(testState.emailKeys[1]).toBe(testState.emailKeys[0]);
  });

  it("does not show the link to an organizer who did not send the invite", async () => {
    await failedInvite();
    const token = (await entry()).inviteToken!;
    const res = await again(second);
    expect(res.json.email).toBe("sent");
    expect(res.text).not.toContain(token);
    expect(res.text).not.toContain("inviteEmail");
    expect(testState.outbox[1].text).toContain(token);
  });

  it("is refused for an inactive entry, one without a record, and other schools' organizers", async () => {
    await failedInvite();
    const { id } = await entry();
    await call(roster.PATCH, admin, p(), { method: "PATCH", body: { id, isActive: false } });
    expect((await again()).status).toBe(409);
    await db.update(s.cycleRoles).set({ isActive: true, inviteEmail: null }).where(eq(s.cycleRoles.id, id));
    expect((await again()).status).toBe(409);

    const elsewhere = `${slug}b`;
    const theirs = await makeCycle((await makeTenant(elsewhere)).id);
    const boss = await verifiedUser(`boss@${elsewhere}.edu`);
    await makeRole(theirs, boss.email, "admin", { userId: boss.id });
    expect((await again(boss)).status).toBe(403);
    expect((await call(inviteAgain, boss, { tenant: elsewhere }, { body: { id } })).status).toBe(404);
    expect(testState.outbox.filter((m) => m.to === email)).toHaveLength(1);
  });
});

describe("the email record", () => {
  it("is cleared once the invite is accepted, so nothing is sent any more", async () => {
    await failedInvite();
    const guest = await verifiedUser(email);
    testState.outbox.length = 0;
    expect((await call(accept, guest, { token: (await entry()).inviteToken! }, { method: "POST" })).status).toBe(200);
    expect((await listed()).emailState).toBeNull();
    expect((await again()).status).toBe(409);
    expect(testState.outbox).toEqual([]);
  });

  it("does not bring back an invite removed while its email was going out", async () => {
    let open!: () => void;
    testState.emailGate = new Promise((r) => (open = r));
    const sending = invite();
    await vi.waitFor(() => expect(testState.outbox).toHaveLength(1));
    const { id } = await entry();
    await call(roster.DELETE, second, p(), { method: "DELETE", search: `?id=${id}` });
    open();
    expect((await sending).status).toBe(201);
    expect(await entry()).toBeUndefined();
  });

  it("belongs to the newest invite when an address is invited again", async () => {
    await failedInvite();
    expect((await invite()).json.email).toBe("sent");
    expect((await listed()).emailState).toBe("sent");
    expect(await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, email)))
      .toHaveLength(1);
  });

  it("shows an invite from before this was recorded without a state", async () => {
    await makeRole(cycle, email, "judge");
    expect((await listed()).emailState).toBeNull();
  });
});

describe("what the organizer reads", () => {
  const member = { invitedEmail: "g@x.edu", role: "judge", acceptedAt: null, inviteToken: "t" };
  it("offers only what works for that person", () => {
    expect(inviteEmailProblem(member, "sent")).toBeNull();
    expect(inviteEmailProblem(member, "failed")).toContain("Copy Invite Link");
    expect(inviteEmailProblem({ ...member, inviteToken: null }, "failed")).not.toContain("Copy");
    const linked = inviteEmailProblem({ ...member, acceptedAt: "2026-12-26" }, "failed")!;
    expect(linked).toContain("already has access");
    expect(linked).not.toContain("Copy");
  });
});
