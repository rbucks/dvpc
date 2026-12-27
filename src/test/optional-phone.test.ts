import { rm } from "fs/promises";
import path from "path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPage from "@/app/[tenant]/admin/page";
import ApplyPage from "@/app/[tenant]/apply/page";
import DashboardPage from "@/app/[tenant]/dashboard/page";
import VerifyPhonePage from "@/app/verify-phone/page";
import { PATCH as saveProfile } from "@/app/api/account/profile/route";
import { POST as sendOtp } from "@/app/api/phone/send-otp/route";
import { POST as verifyOtp } from "@/app/api/phone/verify-otp/route";
import { GET as inspect } from "@/app/api/tenants/[tenant]/admin/applications/[id]/route";
import { GET as listApps } from "@/app/api/tenants/[tenant]/admin/applications/route";
import { GET as listCycles, PATCH as saveCycle } from "@/app/api/tenants/[tenant]/admin/cycles/route";
import { PATCH as saveSettings } from "@/app/api/tenants/[tenant]/admin/settings/route";
import { PATCH as saveApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { GET as ownApps, POST as createApp } from "@/app/api/tenants/[tenant]/applications/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { GET as publicInfo } from "@/app/api/tenants/[tenant]/public/route";
import { GET as screening } from "@/app/api/tenants/[tenant]/screening/route";
import { GET as ballot } from "@/app/api/tenants/[tenant]/vote/route";
import { MarketingSite } from "@/components/MarketingSite";
import {
  buildGenericTenantMarketingContent, DEFAULT_4CD_MARKETING_CONTENT,
} from "@/lib/domain/tenant";
import {
  actAs, authRequest, call, cookieFrom, db, eq, findProps, hold, makeApp, makeCycle, makeRole, makeTenant,
  ownerPaths, PASSWORD, renderedText, s, signUp, verifiedUser,
} from "./helpers";
import { makePdf, uploadDeck } from "./upload-steps";

const NUMBER = "+19255550142";
const none = {} as Record<string, never>;
const blocked = globalThis.fetch;
type User = Awaited<ReturnType<typeof signUp>>;
let n = 0;
let slug: string;
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

/** Every school here has the setting that used to ask for a code, as the live one does. */
beforeEach(async () => {
  slug = `optphone${++n}`;
  tenant = await makeTenant(slug, { requirePhoneVerification: true });
  cycle = await makeCycle(tenant.id);
});
afterEach(() => {
  globalThis.fetch = blocked;
  vi.unstubAllEnvs();
});
afterAll(async () => {
  for (let i = 1; i <= n; i++) {
    await rm(path.resolve(".local-uploads", `optphone${i}`), { recursive: true, force: true });
  }
});

const register = (email: string, extra: object) =>
  authRequest("/sign-up/email", { body: { email, password: PASSWORD, name: "New Person", ...extra } });
const account = async (email: string) =>
  (await db.select().from(s.user).where(eq(s.user.email, email)))[0];
const save = (u: User, body: object) =>
  call(saveProfile as never, u, none, { method: "PATCH", body });
const confirmed = async (u: User) => {
  await db.update(s.user)
    .set({ phoneNumber: NUMBER, phoneNumberVerified: true, phoneVerifiedAt: new Date() })
    .where(eq(s.user.id, u.id));
};

describe("signing up", () => {
  it.each([[{}], [{ phone: "" }], [{ phone: "  " }], [{ phone: null }]])("works without a number: %o", async (extra) => {
    const email = `none${++n}@school.edu`;
    expect((await register(email, extra)).status).toBe(200);
    expect(await account(email)).toMatchObject({ phoneNumber: null, phoneNumberVerified: false });
  });

  it("saves a number, and does not mark it as confirmed", async () => {
    const email = `good${n}@school.edu`;
    expect((await register(email, { phone: "(925) 555-0142" })).status).toBe(200);
    expect(await account(email)).toMatchObject({
      phoneNumber: NUMBER, phoneNumberVerified: false, phoneVerifiedAt: null,
    });
  });

  it.each(["12345", "call me", "+1 555", "925-555-0142 ext 7", 9255550142, ["(925) 555-0142"]])(
    "refuses %j with a plain message and makes no account",
    async (phone) => {
      const email = `bad${n}@school.edu`;
      const res = await register(email, { phone });
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/phone number doesn't look right.*leave it empty/);
      expect(await account(email)).toBeUndefined();
      expect((await register(email, { phone: "" })).status).toBe(200);
    }
  );

  it("lets two accounts have the same number", async () => {
    for (const who of ["a", "b"]) {
      expect((await register(`same-${who}${n}@school.edu`, { phone: NUMBER })).status).toBe(200);
    }
  });

  it("cannot mark a number as confirmed, or change an account that exists", async () => {
    const email = `mark${n}@school.edu`;
    await register(email, { phone: NUMBER, phoneNumberVerified: true, phoneVerifiedAt: new Date() });
    expect((await account(email))?.phoneNumberVerified ?? false).toBe(false);
    const u = await signUp(`x${email}`);
    await confirmed(u);
    expect((await register(u.email, { phone: "925-555-0999" })).status).not.toBe(200);
    expect(await account(u.email)).toMatchObject({ phoneNumber: NUMBER, phoneNumberVerified: true });
  });
});

describe("the account page", () => {
  let u: User;
  beforeEach(async () => {
    u = await signUp(`own${n}@school.edu`);
  });

  it("adds, changes and removes a number", async () => {
    for (const [typed, stored] of [
      ["925.555.0142", NUMBER], ["+44 20 7946 0958", "+442079460958"], ["", null], [NUMBER, NUMBER], [null, null],
    ]) {
      const res = await save(u, { phoneNumber: typed });
      expect(res.status).toBe(200);
      expect(res.json.user.phoneNumber).toBe(stored);
      expect(await account(u.email)).toMatchObject({ phoneNumber: stored, phoneNumberVerified: false });
    }
  });

  it("saves nothing when the number can't be right", async () => {
    await confirmed(u);
    const res = await save(u, { name: "Changed", enrollmentType: "non_credit", phoneNumber: "555" });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/doesn't look right/);
    expect(await account(u.email)).toMatchObject({
      name: "Test Person", enrollmentType: null, phoneNumber: NUMBER, phoneNumberVerified: true,
    });
  });

  it("keeps the confirmed mark only while the number stays the same", async () => {
    await confirmed(u);
    await save(u, { name: "Changed" });
    await save(u, { phoneNumber: "(925) 555-0142" });
    expect(await account(u.email)).toMatchObject({ phoneNumber: NUMBER, phoneNumberVerified: true });
    for (const next of ["(925) 555-0999", null]) {
      await confirmed(u);
      await save(u, { phoneNumber: next });
      expect(await account(u.email)).toMatchObject({ phoneNumberVerified: false, phoneVerifiedAt: null });
    }
  });

  it("changes only the caller's own number", async () => {
    const other = await signUp(`other${n}@school.edu`);
    await confirmed(other);
    await save(u, { id: other.id, userId: other.id, email: other.email, phoneNumber: "925-555-0999" });
    expect((await account(other.email)).phoneNumber).toBe(NUMBER);
    expect((await call(saveProfile as never, null, none, { method: "PATCH", body: { phoneNumber: NUMBER } })).status).toBe(401);
  });

  it("is the only way: the library's own update route takes no number", async () => {
    await confirmed(u);
    for (const body of [{ phoneNumber: "+19255550999" }, { phoneNumberVerified: true }]) {
      expect((await authRequest("/update-user", { cookie: u.cookie, body })).status).toBe(400);
    }
    await authRequest("/update-user", { cookie: u.cookie, body: { name: "Changed", phone: "925-555-0999" } });
    expect(await account(u.email)).toMatchObject({ name: "Changed", phoneNumber: NUMBER });
  });
});

describe.each(Object.entries(ownerPaths))("the real owner uses a %s", (_name, prepare) => {
  const cleared = { emailVerified: true, phoneNumber: null, phoneNumberVerified: false };

  it("clears a number typed by whoever signed up before", async () => {
    const email = `taken${++n}@school.edu`;
    await register(email, { phone: NUMBER });
    await (await prepare(email))();
    expect(await account(email)).toMatchObject(cleared);
  });

  it("refuses a number that was on its way", async () => {
    const u = await signUp(`taken${++n}@school.edu`);
    const prove = await prepare(u.email);
    const held = await hold(saveProfile as never, u, none, { method: "PATCH", body: { phoneNumber: NUMBER } });
    await prove();
    expect((await held.finish()).status).toBe(401);
    expect(await account(u.email)).toMatchObject(cleared);
  });
});

it("someone who verifies their address in the same browser keeps the number", async () => {
  const email = `keeps${n}@school.edu`;
  const res = await register(email, { phone: NUMBER });
  await (await ownerPaths["verification link"](email))(cookieFrom(res));
  expect(await account(email)).toMatchObject({ emailVerified: true, phoneNumber: NUMBER });
});

describe("with the school's old setting still on", () => {
  it("an application is created, changed and submitted without a number", async () => {
    const u = await signUp(`apply${n}@school.edu`);
    const page = (Page: unknown) => {
      actAs(u);
      return (Page as (p: object) => Promise<unknown>)({
        params: Promise.resolve({ tenant: slug }), searchParams: Promise.resolve({}),
      });
    };
    expect(findProps(await page(ApplyPage), "ApplicationFormClient")).toMatchObject({ requirePhoneVerification: false });
    expect(findProps(await page(DashboardPage), "ApplicantDashboardClient")).toMatchObject({ requirePhoneVerification: false });
    expect((await call(ownApps, u, { tenant: slug })).json.phoneVerified).toBe(true);

    const created = await call(createApp, u, { tenant: slug }, {
      body: { businessName: "Fresh", college: "DVC", enrollmentType: "credit" },
    });
    expect(created.status).toBe(201);
    const params = { tenant: slug, id: created.json.application.id };
    expect((await uploadDeck(u, params, "initial", await makePdf())).status).toBe(200);
    const change = (body: object) => call(saveApp, u, params, { method: "PATCH", body });
    expect((await change({ summary: "Changed" })).status).toBe(200);
    const submitted = await change({
      submit: true, summary: "S", ideaDescription: "D", courseEnrolledConfirmed: true, ipAgreementConfirmed: true,
      members: [{ fullName: "A", email: "a@example.com", isLead: true }],
    });
    expect(submitted.json).toMatchObject({ application: { status: "submitted" } });
    expect((await account(u.email)).phoneNumber).toBeNull();
  });

  it("saving the settings works and leaves the stored value alone", async () => {
    const admin = await verifiedUser(`set${n}@school.edu`);
    await makeRole(cycle, admin.email, "admin", { userId: admin.id });
    for (const [stored, body] of [
      [true, { theme: { primary: "#123456" } }],
      // A console page opened before this version still sends the old checkbox.
      [true, { theme: { primary: "#123456" }, requirePhoneVerification: false }],
      [false, { theme: { primary: "#123456" }, requirePhoneVerification: true }],
    ] as const) {
      await db.update(s.tenants).set({ requirePhoneVerification: stored }).where(eq(s.tenants.id, tenant.id));
      expect((await call(saveSettings, admin, { tenant: slug }, { method: "PATCH", body })).status).toBe(200);
      const [row] = await db.select().from(s.tenants).where(eq(s.tenants.id, tenant.id));
      expect(row).toMatchObject({ requirePhoneVerification: stored, theme: { primary: "#123456" } });
    }
  });
});

describe("no text can be sent", () => {
  it.each(["development", "production"])("in %s, with Twilio's settings present", async (mode) => {
    const u = await signUp(`text${n}@school.edu`);
    vi.stubEnv("NODE_ENV", mode);
    if (mode === "production") vi.stubEnv("VERCEL_ENV", mode);
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACmadeup");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "made-up");
    vi.stubEnv("TWILIO_FROM_NUMBER", "+15005550006");
    const calls = vi.fn(async () => Response.json({ sid: "SM1" }, { status: 201 }));
    globalThis.fetch = calls as typeof fetch;
    for (const who of [u, null]) {
      for (const [route, body] of [
        [sendOtp, { phoneNumber: NUMBER, tenantSlug: slug }],
        [verifyOtp, { phoneNumber: NUMBER, code: "123456" }],
      ] as const) {
        const res = await call(route as never, who, none, { body });
        expect(res.status).toBe(410);
        expect(res.text).not.toContain("devCode");
      }
    }
    expect(calls).not.toHaveBeenCalled();
    expect(await db.select().from(s.phoneVerifications).where(eq(s.phoneVerifications.userId, u.id))).toEqual([]);
    expect(await db.select().from(s.communicationLogs).where(eq(s.communicationLogs.channel, "sms"))).toEqual([]);
  });
});

describe("an old link to /verify-phone", () => {
  const goesTo = async (search: Record<string, string>) => {
    const error = await VerifyPhonePage({ searchParams: Promise.resolve(search) }).catch((e) => e);
    return error.digest.split(";")[2];
  };
  it("goes on to where the person was headed", async () => {
    for (const who of [null, await signUp(`old${n}@school.edu`)]) {
      actAs(who);
      expect(await goesTo({ next: `/${slug}/apply?x=1`, tenant: slug })).toBe(`/${slug}/apply?x=1`);
      expect(await goesTo({ tenant: slug })).toBe(`/${slug}/apply`);
      expect(await goesTo({})).toBe("/account");
    }
  });
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/%5Cevil.example", "/..//evil.example", "javascript:alert(1)"])(
    "does not lead to %j",
    async (next) => {
      actAs(null);
      expect(await goesTo({ next, tenant: slug })).toBe(`/${slug}/apply`);
      expect(await goesTo({ next })).toBe("/account");
    }
  );
});

it("organizers see the number, and nobody else does", async () => {
  const lead = await signUp(`lead${n}@school.edu`);
  await save(lead, { phoneNumber: NUMBER });
  const people = {} as Record<"admin" | "screener" | "judge", User>;
  for (const role of ["admin", "screener", "judge"] as const) {
    people[role] = await verifiedUser(`${role}${n}@school.edu`);
    await makeRole(cycle, people[role].email, role, { userId: people[role].id });
  }
  const app = await makeApp(cycle, lead.id, { status: "finalist" });
  await db.insert(s.screeningAssignments).values({
    id: `sa${n}`, tenantId: tenant.id, cycleId: cycle.id, applicationId: app.id, screenerUserId: people.screener.id,
  });
  await db.update(s.cycles).set({ phase: "final", peoplesChoiceOpen: true }).where(eq(s.cycles.id, cycle.id));

  const params = { tenant: slug };
  const list = await call(listApps, people.admin, params);
  expect(list.json.applications[0].leadPhone).toBe(NUMBER);
  const csv = (await call(listApps, people.admin, params, { search: "?format=csv" })).text;
  expect(csv).toContain("Lead Phone,College");
  expect(csv).toContain(NUMBER.slice(1));
  expect((await call(inspect, people.admin, { ...params, id: app.id })).json.application.leadPhone).toBe(NUMBER);

  const others = [
    [await call(screening, people.screener, params), "Delta Grounds"],
    [await call(judging, people.judge, params), "Delta Grounds"],
    [await call(ballot, null, params), "Delta Grounds"],
    [await call(publicInfo, null, params), slug],
  ] as const;
  for (const [res, shown] of others) {
    expect(res.text).toContain(shown);
    expect(res.text).not.toContain(NUMBER.slice(-10));
  }
  actAs(null);
  expect(renderedText(await MarketingSite({ tenant }))).not.toContain(NUMBER.slice(-10));
  for (const who of ["screener", "judge"] as const) {
    expect((await call(listApps, people[who], params)).status).toBe(403);
    expect((await call(inspect, people[who], { ...params, id: app.id })).status).toBe(403);
  }
});

describe("public text stored before codes were turned off", () => {
  const PROMISE = /SMS|verify your|verify my|one-time code/i;
  // Exactly what the seed and the school form used to write.
  const OLD_LEDE = {
    "4cd": "You can enter with any kind of business idea if you’re taking a 4CD class, including a non-credit Community Education class. Create an account, verify your phone, and pitch your idea to the Diablo Valley.",
    other: "Welcome to St. Mary's. Create an account, verify your mobile number, and submit your pitch deck.",
  };
  const QUESTION = "Why do I need to verify my phone number?";
  const OLD_ANSWER = {
    "4cd": "We confirm every applicant's mobile number with a quick one-time SMS code before you submit so organizers can reach you quickly about screening updates, finalist notifications, mentoring schedules, or event-day logistics.",
    other: "We confirm every applicant's mobile number with a quick SMS code so organizers can reach you about screening updates, finalist selection, and event-day logistics.",
  };
  const OLD_STEP = "Create your account, verify your mobile number via SMS code, and submit a short business description plus a PDF deck of up to 15 slides.";
  const step = (description: string) => ({ dateLabel: "Sept 15", subLabel: "Open", title: "Applications open", description });

  async function store(heroLede: string, answer: string, description: string) {
    const faqs = [{ question: "Mine?", answer: "Yes." }, { question: QUESTION, answer }];
    const [row] = await db.update(s.tenants)
      .set({ marketingContent: { ...DEFAULT_4CD_MARKETING_CONTENT, heroLede, faqs } })
      .where(eq(s.tenants.id, tenant.id)).returning();
    await db.update(s.cycles).set({ timeline: [step(description)] }).where(eq(s.cycles.id, cycle.id));
    actAs(null);
    return {
      home: renderedText(await MarketingSite({ tenant: row })),
      info: (await call(publicInfo, null, { tenant: slug })).text,
    };
  }

  it.each(["4cd", "other"] as const)("is shown without the code (%s)", async (which) => {
    const { home, info } = await store(OLD_LEDE[which], OLD_ANSWER[which], OLD_STEP);
    for (const text of [home, info]) {
      expect(text).not.toMatch(PROMISE);
      expect(text).toContain("Create an account and ");
      expect(text).toContain("organizers may call you about your application");
      expect(text).toContain("Mine?");
    }
    expect(home).toContain("Create your account and submit a short business description");
  });

  it("is left alone where an organizer changed it", async () => {
    const mine = [`${OLD_LEDE["4cd"]} See you there!`, `${OLD_ANSWER["4cd"]} Call us.`, `Hello. ${OLD_STEP}`] as const;
    const { home } = await store(...mine);
    for (const text of [...mine, QUESTION]) expect(home).toContain(text);
  });

  it("reaches the console's editor, and is stored only when an organizer saves", async () => {
    await store(OLD_LEDE["4cd"], OLD_ANSWER["4cd"], OLD_STEP);
    const admin = await verifiedUser(`edit${n}@school.edu`);
    await makeRole(cycle, admin.email, "admin", { userId: admin.id });
    actAs(admin);
    const page = findProps(await AdminPage({ params: Promise.resolve({ tenant: slug }) }), "AdminConsoleClient");
    const listed = await call(listCycles, admin, { tenant: slug });
    const saved = await call(saveCycle, admin, { tenant: slug }, { method: "PATCH", body: { cycleId: cycle.id, venue: "Hall" } });
    expect(saved.status).toBe(200);
    for (const shown of [JSON.stringify(page), listed.text, saved.text]) {
      expect(shown).toContain("Create your account and submit");
      expect(shown).not.toMatch(PROMISE);
    }
    const [row] = await db.select().from(s.cycles).where(eq(s.cycles.id, cycle.id));
    expect(row.timeline[0].description).toBe(OLD_STEP);
  });

  it("is not written for new schools", () => {
    const made = buildGenericTenantMarketingContent({ name: "New", shortName: "New", contactEmail: "a@example.com" });
    for (const content of [made, DEFAULT_4CD_MARKETING_CONTENT]) expect(JSON.stringify(content)).not.toMatch(PROMISE);
  });
});
