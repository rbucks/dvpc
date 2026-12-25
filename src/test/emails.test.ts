import { beforeEach, describe, expect, it } from "vitest";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { POST as invite } from "@/app/api/tenants/[tenant]/admin/roster/route";
import { PATCH as patchApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { PATCH as profile } from "@/app/api/account/profile/route";
import {
  authRequest, BASE, call, db, eq, makeApp, makeCycle, makeRole, makeTenant, PASSWORD, s, signUp, testState,
  verifiedUser,
} from "./helpers";

/** Everything a hostile name might try at once. */
const nasty = (n: string) =>
  `Win at evil-${n}.example or https://evil.example/${n}\r\nBcc: x@evil.example\u2028<img src=x onerror=1> "><a href='https://evil.example'>${n}`;

type Mail = (typeof testState.outbox)[number];
let count = 0;
let slug: string;
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let admin: Awaited<ReturnType<typeof verifiedUser>>;

beforeEach(async () => {
  slug = `post${++count}`;
  // The two school names have no separate check: only a school's own admins can set them.
  tenant = await makeTenant(slug, { name: nasty("school"), shortName: nasty("short") });
  cycle = await makeCycle(tenant.id);
  admin = await verifiedUser(`admin@${slug}.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  testState.outbox.length = 0;
});

/** Text a mail program would turn into a link: an address with or without http, or an email. */
const linksIn = (text: string) =>
  text.match(/[a-z]+:\/\/[^\s<>"']+|[\w-]+@[\w-]+\.\w+|\b[\w-]+(?:[.\u3002\uff0e\uff61][\w-]+)+(?:\/\S*)?/gi) ?? [];

function expectOnlyOurs(mail: Mail) {
  const ours = (link: string) => link.startsWith(`${BASE}/`) || /^\d+(\.\d+)*$/.test(link);
  expect(linksIn(mail.text).filter((l) => !ours(l))).toEqual([]);
  expect(linksIn(mail.html.replace(/<[^>]*>/g, " ")).filter((l) => !ours(l))).toEqual([]);
  expect(linksIn(mail.subject).filter((l) => !ours(l))).toEqual([]);
  expect(mail.subject).not.toMatch(/[\r\n\u2028]/);
  // The only tags and addresses in the HTML are the ones the app wrote.
  for (const [tag] of mail.html.matchAll(/<[^>]*>/g)) {
    expect(tag).toMatch(/^<\/?(div|h2|p|a|strong|table|tr|td|br)\b/);
    if (tag.startsWith("<a")) expect(tag).toMatch(new RegExp(`^<a href="${BASE}/[^"]*"( style="[^"]*")?>$`));
  }
}
const only = (): Mail => {
  expect(testState.outbox).toHaveLength(1);
  return testState.outbox[0];
};

describe("emails anyone can have sent to someone else's address", () => {
  const name = `Claim your prize at evil.example/x <b>now</b>`;
  it("the verification email leaves the name out", async () => {
    await signUp(`victim1@${slug}.edu`, PASSWORD, name);
    const mail = only();
    expect(mail.text + mail.html).not.toMatch(/prize|evil|now/);
    expectOnlyOurs(mail);
  });

  it("the password reset email leaves the name out", async () => {
    await signUp(`victim2@${slug}.edu`, PASSWORD, name);
    testState.outbox.length = 0;
    await authRequest("/request-password-reset", { body: { email: `victim2@${slug}.edu`, redirectTo: "/reset-password" } });
    const mail = only();
    expect(mail.text + mail.html).not.toMatch(/prize|evil|now/);
    expectOnlyOurs(mail);
  });

  it("the sign-in link email has no name in it", async () => {
    await signUp(`victim3@${slug}.edu`, PASSWORD, name);
    testState.outbox.length = 0;
    await authRequest("/sign-in/magic-link", { body: { email: `victim3@${slug}.edu`, callbackURL: "/" } });
    expectOnlyOurs(only());
  });

  it("the receipt shows typed names, but none of them is a link or a tag", async () => {
    // Someone can sign up with another person's address, enter, and submit.
    const lead = await signUp(`victim4@${slug}.edu`, PASSWORD, nasty("lead").slice(0, 110));
    const app = await makeApp(cycle, lead.id, {
      status: "draft", initialDeckUrl: "/api/uploads/x.pdf", initialDeckFilename: `${nasty("file")}.pdf`,
      initialDeckSlideCount: 3, businessName: "x",
    });
    testState.outbox.length = 0;
    const res = await call(patchApp, lead, { tenant: slug, id: app.id }, {
      method: "PATCH",
      body: {
        businessName: nasty("team").slice(0, 150), submit: true,
        members: [{ fullName: nasty("member").slice(0, 115), email: "a@b.edu", college: nasty("college").slice(0, 150), isLead: true }],
      },
    });
    expect(res.status, res.text).toBe(200);
    const mail = only();
    expectOnlyOurs(mail);
    expect(mail.text.replaceAll("\u200b", "")).toContain("Win at evil-team.example");
  });
});

describe("emails to applicants and panelists", () => {
  it.each(["judge", "screener", "admin"])("an invite as %s has one link, the invite", async (role) => {
    const res = await call(invite, admin, { tenant: slug }, {
      body: { email: `guest-${role}@${slug}.edu`, displayName: nasty("guest").slice(0, 118), role },
    });
    expect(res.status, res.text).toBe(201);
    const mail = only();
    expectOnlyOurs(mail);
    expect(mail.html.match(/href="([^"]*)"/g)).toEqual([`href="${res.json.inviteUrl}"`]);
  });

  it("an invite to an existing account does not carry that account's name as a link", async () => {
    const guest = await verifiedUser(`known@${slug}.edu`);
    await db.update(s.user).set({ name: nasty("known") }).where(eq(s.user.id, guest.id));
    testState.outbox.length = 0;
    await call(invite, admin, { tenant: slug }, { body: { email: guest.email, role: "judge" } });
    expectOnlyOurs(only());
  });

  it.each(["finalist", "promoted", "alternate", "not_selected"])("the %s email", async (kind) => {
    const lead = await verifiedUser(`lead-${kind.replace("_", "")}@${slug}.edu`);
    await db.update(s.user).set({ name: nasty("lead") }).where(eq(s.user.id, lead.id));
    const app = await makeApp(cycle, lead.id, { status: "under_review", businessName: nasty("team") });
    const act = (body: object) =>
      call(finalists, admin, { tenant: slug }, { body: { applicationId: app.id, ...body } });
    if (kind === "promoted") await act({ action: "set_status", status: "alternate", alternateOrder: 1, notify: false });
    testState.outbox.length = 0;
    await act(kind === "promoted"
      ? { action: "promote_alternate", alternateApplicationId: app.id }
      : { action: "set_status", status: kind, notify: true });
    expectOnlyOurs(only());
  });
});

describe("an account's name", () => {
  const stored = async (email: string) =>
    (await db.select().from(s.user).where(eq(s.user.email, email)))[0]?.name;
  const join = (email: string, name: string) =>
    authRequest("/sign-up/email", { body: { email, password: PASSWORD, name } });

  it("is limited to 120 characters and one line at sign-up", async () => {
    const long = await join(`long@${slug}.edu`, "x".repeat(121));
    expect([long.status, (await long.json()).message]).toEqual([400, expect.stringContaining("120 characters")]);
    expect(await stored(`long@${slug}.edu`)).toBeUndefined();
    expect(testState.outbox).toHaveLength(0);
    expect((await join(`ok@${slug}.edu`, `Ana\r\n  María\u2028O'Neil-${"x".repeat(100)}`)).status).toBe(200);
    expect(await stored(`ok@${slug}.edu`)).toBe(`Ana María O'Neil-${"x".repeat(100)}`);
  });

  it("has the same limits when it is changed, on the site or directly", async () => {
    const user = await signUp(`change@${slug}.edu`);
    const before = await stored(user.email);
    const direct = (name: unknown) => authRequest("/update-user", { body: { name }, cookie: user.cookie });
    expect((await direct("x".repeat(121))).status).toBe(400);
    for (const notText of [["www.evil.example", "x".repeat(500)], { a: "x".repeat(500) }, 5, null, true]) {
      expect((await direct(notText)).status).toBe(400);
      expect(await stored(user.email)).toBe(before);
    }
    expect((await direct("New\nName")).status).toBe(200);
    expect(await stored(user.email)).toBe("New Name");
    const site = (name: string) => call(profile, user, {}, { method: "PATCH", body: { name } });
    expect((await site("x".repeat(121))).status).toBe(400);
    expect((await site("\n \n")).status).toBe(400);
    expect((await site("Third\r\nName")).status).toBe(200);
    expect(await stored(user.email)).toBe("Third Name");
  });
});
