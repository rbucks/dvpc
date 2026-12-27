import { and } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  actAs, call, db, eq, makeCycle, makeRole, makeTenant, renderedText, s, signUp, testState,
  verifiedUser,
} from "./helpers";
import { sendEmail, sendSms } from "@/lib/comms";
import { html } from "@/lib/domain/email-html";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { POST as accept } from "@/app/api/invites/[token]/accept/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as messages } from "@/app/api/tenants/[tenant]/admin/messages/route";
import { afterRemoval } from "@/components/AdminConsoleClient";
import InvitePage from "@/app/invite/[token]/page";

type User = { id: string; email: string; cookie: string };
type Entry = typeof s.cycleRoles.$inferSelect & { needsNewInvite: boolean; invitedByName?: string };
let n = 0;
let slug: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let boss: User;
const p = () => ({ tenant: slug });

beforeEach(async () => {
  slug = `adm${++n}`;
  cycle = await makeCycle((await makeTenant(slug)).id);
  boss = await admin(`boss${n}@school.edu`);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function admin(email: string) {
  const u = await verifiedUser(email);
  await makeRole(cycle, email, "admin", { userId: u.id, acceptedAt: new Date() });
  return u;
}
const invite = async (by: User, email: string, role = "admin") => {
  const res = await call(roster.POST, by, p(), { body: { email, role } });
  expect(res.status, res.text).toBe(201);
  return res.json.member as Entry;
};
const take = (user: User, token: string) => call(accept, user, { token }, { method: "POST" });
const entryOf = async (email: string) =>
  (await db.select().from(s.cycleRoles).where(
    and(eq(s.cycleRoles.invitedEmail, email), eq(s.cycleRoles.role, "admin"))))[0];
const isAdmin = async (user: User) => {
  actAs(user);
  return (await getTenantUserRoles((await getCurrentUser())!, cycle.tenantId, cycle.id)).isAdmin;
};
const remove = async (by: User, email: string) =>
  call(roster.DELETE, by, p(), { method: "DELETE", search: `?id=${(await entryOf(email)).id}` });
const deactivate = async (by: User, email: string) =>
  call(roster.PATCH, by, p(), {
    method: "PATCH", body: { id: (await entryOf(email)).id, isActive: false },
  });
const page = async (user: User | null, token: string) => {
  actAs(user);
  return renderedText(await InvitePage({ params: Promise.resolve({ token }) }));
};

describe("an admin invite works only for the invited address", () => {
  it("is refused to another verified account, without showing the address", async () => {
    const other = await verifiedUser(`other${n}@mail.com`);
    const member = await invite(boss, `new${n}@school.edu`);
    const res = await take(other, member.inviteToken!);
    expect(res.status).toBe(403);
    expect(res.text).not.toContain(`new${n}@`);
    expect(await isAdmin(other)).toBe(false);
    expect(await entryOf(`new${n}@school.edu`)).toMatchObject({ userId: null, acceptedAt: null });
    for (const viewer of [other, null]) {
      expect(await page(viewer, member.inviteToken!)).not.toContain(`new${n}@`);
    }
    expect(await page(other, member.inviteToken!)).not.toContain(member.inviteToken);
  });

  it("is refused to an unverified account with the right address", async () => {
    const squatter = await signUp(`new${n}@school.edu`);
    const member = await invite(boss, squatter.email);
    expect((await take(squatter, member.inviteToken!)).status).toBe(403);
    expect(await isAdmin(squatter)).toBe(false);
  });

  it.each(["New%@School.edu", "NEW%@SCHOOL.EDU"])("ignores case, as in %s", async (raw) => {
    const typedAddress = raw.replace("%", String(n));
    const member = await invite(boss, typedAddress);
    const person = await verifiedUser(typedAddress.toLowerCase());
    expect((await take(person, member.inviteToken!)).status).toBe(200);
    expect(await isAdmin(person)).toBe(true);
  });

  it.each(["new%+x@school.edu", "new%@school.edu.evil.com", "n.ew%@school.edu"])(
    "treats %s as a different address",
    async (raw) => {
      const other = await verifiedUser(raw.replace("%", String(n)));
      const member = await invite(boss, `new${n}@school.edu`);
      expect((await take(other, member.inviteToken!)).status).toBe(403);
      expect(await isAdmin(other)).toBe(false);
    }
  );

  it("control: judge links still work for whoever they are sent to", async () => {
    const other = await verifiedUser(`other${n}@mail.com`);
    const member = await invite(boss, `new${n}@school.edu`, "judge");
    expect((await take(other, member.inviteToken!)).status).toBe(200);
  });
});

describe("the sender of an invite", () => {
  it("is recorded and shown for every role", async () => {
    for (const role of ["admin", "judge", "screener"]) await invite(boss, `x${n}@school.edu`, role);
    const rows = await db.select().from(s.cycleRoles).where(eq(s.cycleRoles.invitedEmail, `x${n}@school.edu`));
    expect(rows.map((r) => r.invitedBy)).toEqual([boss.id, boss.id, boss.id]);
    const list = (await call(roster.GET, boss, p())).json.roster as Entry[];
    expect(list.find((r) => r.role === "judge")!.invitedByName).toContain(boss.email);
  });

  it("changes when someone else sends the invite again, but not for an active admin", async () => {
    const second = await admin(`second${n}@school.edu`);
    await invite(boss, `x${n}@school.edu`);
    expect((await invite(second, `x${n}@school.edu`)).invitedBy).toBe(second.id);
    await isAdmin(await verifiedUser(`x${n}@school.edu`));
    expect((await invite(boss, `x${n}@school.edu`)).invitedBy).toBe(second.id);
  });
});

describe("another admin's pending link", () => {
  it.each(["admin", "judge", "screener"])("is in no response, and not in the message log: %s", async (role) => {
    const second = await admin(`second${n}@school.edu`);
    const member = await invite(boss, `x${n}@school.edu`, role);
    const change = (body: object) =>
      call(roster.PATCH, second, p(), { method: "PATCH", body: { id: member.id, ...body } });
    const seen = [
      await call(roster.GET, second, p()),
      await call(messages, second, p()),
      await change({ isActive: false }),
      await change({ isActive: true }),
      await change({ isStandIn: true }),
    ];
    for (const res of seen) {
      expect(res.status).toBe(200);
      expect(res.text).not.toContain(member.inviteToken);
    }
    // Reactivating it did not make it theirs.
    const own = (await call(roster.GET, boss, p())).json.roster as Entry[];
    expect(own.find((r) => r.id === member.id)!.inviteToken).toBe(member.inviteToken);
  });

  it("belongs to whoever sends the invite again, and the earlier link stops working", async () => {
    const second = await admin(`second${n}@school.edu`);
    const first = await invite(boss, `x${n}@school.edu`, "judge");
    const again = await invite(second, `x${n}@school.edu`, "judge");
    expect((await call(roster.GET, second, p())).text).toContain(again.inviteToken);
    expect((await call(roster.GET, boss, p())).text).not.toContain(again.inviteToken);
    const person = await verifiedUser(`x${n}@school.edu`);
    expect((await take(person, first.inviteToken!)).status).toBe(404);
    expect((await take(person, again.inviteToken!)).status).toBe(200);
  });

  it.each([["production", ""], ["production", "preview"], ["development", "preview"]])(
    "is not printed in a deployment's log without an email service (%s %s)",
    async (nodeEnv, vercelEnv) => {
      vi.stubEnv("NODE_ENV", nodeEnv);
      vi.stubEnv("VERCEL_ENV", vercelEnv);
      vi.stubEnv("RESEND_API_KEY", "");
      const lines: string[] = [];
      for (const m of ["log", "error", "warn", "info"] as const) {
        vi.spyOn(console, m).mockImplementation((...a) => void lines.push(a.join(" ")));
      }
      await sendEmail({ to: "a@b.c", subject: "s", text: "https://x/invite/SECRET", html: html`` });
      await sendSms({ to: "+1", body: "code 424242" });
      expect(lines.join("\n")).toMatch(/RESEND_API_KEY[\s\S]*TWILIO_/);
      expect(lines.join("\n")).not.toMatch(/SECRET|424242/);
    }
  );
});

describe.each([["removing", remove], ["deactivating", deactivate]] as const)("%s an admin", (_w, act) => {
  it("cancels every pending invite they sent and says which", async () => {
    const bad = await admin(`bad${n}@school.edu`);
    const other = await makeCycle(cycle.tenantId, { isActive: false, year: 2026 });
    const mine = await invite(bad, `friend${n}@mail.com`);
    const paused = await invite(bad, `paused${n}@mail.com`);
    await deactivate(boss, paused.invitedEmail);
    await makeRole(other, `past${n}@mail.com`, "admin", { invitedBy: bad.id });
    const theirs = [
      await invite(bad, `judge${n}@mail.com`, "judge"),
      await invite(bad, `screener${n}@mail.com`, "screener"),
    ];
    const taken = await invite(bad, `taken${n}@mail.com`, "judge");
    const judge = await verifiedUser(`other-address${n}@mail.com`);
    await take(judge, taken.inviteToken!);
    const fromBoss = await invite(boss, `kept${n}@school.edu`);
    const bossJudge = await invite(boss, `kept${n}@school.edu`, "judge");
    const accepted = await invite(bad, `accepted${n}@school.edu`);
    const colleague = await verifiedUser(accepted.invitedEmail);
    expect(await isAdmin(colleague)).toBe(true);

    const elsewhere = await makeCycle((await makeTenant(`${slug}-other`)).id);
    await makeRole(elsewhere, `else${n}@mail.com`, "admin", { invitedBy: bad.id });

    const res = await act(boss, bad.email);
    expect(res.status).toBe(200);
    expect(res.json.cancelled.map((c: Entry & { email: string }) => `${c.email} ${c.role}`).sort()).toEqual([
      `friend${n}@mail.com admin`, `judge${n}@mail.com judge`, `past${n}@mail.com admin`,
      `paused${n}@mail.com admin`, `screener${n}@mail.com screener`,
    ]);
    const friend = await verifiedUser(`friend${n}@mail.com`);
    expect((await take(friend, mine.inviteToken!)).status).toBe(404);
    expect(await isAdmin(friend)).toBe(false);
    expect(await isAdmin(colleague)).toBe(true);
    expect(await entryOf(fromBoss.invitedEmail)).toBeTruthy();
    expect(await entryOf(`else${n}@mail.com`)).toBeTruthy();
    for (const link of theirs) expect((await take(bad, link.inviteToken!)).status).toBe(404);
    // Someone who had already accepted stays, and so do links another admin sent.
    expect((await take(judge, taken.inviteToken!)).status).toBe(200);
    expect((await take(await verifiedUser(`any${n}@mail.com`), bossJudge.inviteToken!)).status).toBe(200);
  });

  it("names the admins they invited who still have access", async () => {
    const bad = await admin(`bad${n}@school.edu`);
    const [kept, gone] = [`kept${n}@school.edu`, `gone${n}@school.edu`];
    for (const email of [kept, gone]) await invite(bad, (await verifiedUser(email)).email);
    // They are not listed themselves.
    await db.update(s.cycleRoles).set({ invitedBy: bad.id }).where(eq(s.cycleRoles.userId, bad.id));
    await invite(boss, (await verifiedUser(`boss-friend${n}@school.edu`)).email);
    await invite(bad, (await verifiedUser(`judge${n}@school.edu`)).email, "judge");
    await deactivate(boss, gone);
    // The same person in another year is listed once.
    const past = await makeCycle(cycle.tenantId, { isActive: false, year: 2026 });
    await makeRole(past, kept, "admin", { invitedBy: bad.id, userId: (await entryOf(kept)).userId });
    const res = await act(boss, bad.email);
    expect(res.json.invitedAdmins).toEqual([{ name: expect.any(String), email: kept }]);
    const text = afterRemoval(res.json);
    expect(text).toContain(`(${kept})`);
    expect(text).not.toContain(gone);
  });

  it("covers an admin whose entry was linked by address only", async () => {
    const bad = await verifiedUser(`bad${n}@school.edu`);
    await makeRole(cycle, bad.email, "admin", { invitedBy: boss.id });
    await db.insert(s.tenantMemberships).values({
      id: `tm${n}`, tenantId: cycle.tenantId, userId: bad.id, role: "tenant_admin",
    });
    await makeRole(cycle, `friend${n}@mail.com`, "admin", { invitedBy: bad.id });
    expect((await act(boss, bad.email)).json.cancelled).toHaveLength(1);
  });

  it("removing them as a judge only cancels nothing", async () => {
    const bad = await admin(`bad${n}@school.edu`);
    await invite(bad, `friend${n}@mail.com`);
    const judge = await makeRole(cycle, bad.email, "judge", { userId: bad.id });
    const res = _w === "removing"
      ? await call(roster.DELETE, boss, p(), { method: "DELETE", search: `?id=${judge.id}` })
      : await call(roster.PATCH, boss, p(), { method: "PATCH", body: { id: judge.id, isActive: false } });
    expect(res.json.cancelled).toEqual([]);
    expect(await entryOf(`friend${n}@mail.com`)).toBeTruthy();
  });

  it("either cancels an invite or loses to its acceptance, never both", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 24 && (seen.size < 2 || i < 8); i++) {
      const bad = await admin(`bad${n}-${i}@school.edu`);
      const friend = await signUp(`friend${n}-${i}@mail.com`);
      const mine = await invite(bad, friend.email);
      await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, friend.id));
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const [took, gone] = await Promise.all([
        wait(i % 3 === 0 ? 8 : 0).then(() => take(friend, mine.inviteToken!)),
        wait(i % 3 === 1 ? 8 : 0).then(() => act(boss, bad.email)),
      ]);
      expect(gone.status).toBe(200);
      expect([200, 404]).toContain(took.status);
      expect(gone.json.cancelled).toHaveLength(took.status === 200 ? 0 : 1);
      expect(await isAdmin(friend)).toBe(took.status === 200);
      expect(await isAdmin(bad)).toBe(false);
      seen.add(String(took.status));
    }
    expect([...seen].sort()).toEqual(["200", "404"]);
  });

  it("refuses an invite the removed admin was still sending", async () => {
    const bad = await admin(`bad${n}@school.edu`);
    const [sent, gone] = await Promise.all([
      call(roster.POST, bad, p(), { body: { email: `late${n}@mail.com`, role: "admin" } }),
      act(boss, bad.email),
    ]);
    const left = await entryOf(`late${n}@mail.com`);
    expect(left).toBeUndefined();
    expect(gone.json.cancelled).toHaveLength(sent.status === 201 ? 1 : 0);
  });
});

describe("admin invites from before senders were recorded", () => {
  it("do not work by link or by address, and work once sent again", async () => {
    const old = await makeRole(cycle, `old${n}@school.edu`, "admin", { invitedBy: null });
    const person = await verifiedUser(old.invitedEmail);
    expect(await isAdmin(person)).toBe(false);
    const res = await take(person, old.inviteToken!);
    expect(res.status).toBe(410);
    expect(await page(person, old.inviteToken!)).toContain("Invite not found");
    const list = (await call(roster.GET, boss, p())).json.roster as Entry[];
    expect(list.find((r) => r.id === old.id)).toMatchObject({ needsNewInvite: true, inviteToken: null });

    await invite(boss, person.email);
    expect(await isAdmin(person)).toBe(true);
  });

  it("control: accepted admins and judge invites keep working", async () => {
    const done = await admin(`done${n}@school.edu`);
    expect(await isAdmin(done)).toBe(true);
    const old = await makeRole(cycle, `old${n}@school.edu`, "judge");
    const person = await verifiedUser(old.invitedEmail);
    expect((await take(person, old.inviteToken!)).status).toBe(200);
    expect(testState.blockedHosts).toEqual([]);
  });
});
