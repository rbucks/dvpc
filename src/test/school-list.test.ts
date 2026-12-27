import fs from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountPage from "@/app/account/page";
import EditPage from "@/app/[tenant]/apply/[id]/page";
import ApplyPage from "@/app/[tenant]/apply/page";
import PlatformPage from "@/app/platform/page";
import SignupPage from "@/app/signup/page";
import { PATCH as saveProfile } from "@/app/api/account/profile/route";
import { PATCH as change, POST as add } from "@/app/api/platform/schools/route";
import { PATCH as saveApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { POST as createApp } from "@/app/api/tenants/[tenant]/applications/route";
import { AccountClient } from "@/components/AccountClient";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";
import { PlatformAdminClient } from "@/components/PlatformAdminClient";
import { SignupClient } from "@/components/SignupClient";
import { DEFAULT_4CD_COLLEGES } from "@/lib/domain/tenant";
import {
  actAs, authRequest, call, cookieFrom, db, eq, findProps, lastLink, makeApp, makeCycle, makeRole, makeTenant,
  PASSWORD, s, signUp, verifiedUser,
} from "./helpers";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {} }),
}));

const FIRST = "4CD (Contra Costa Community College District)";
const none = {} as Record<string, never>;
type User = Awaited<ReturnType<typeof signUp>>;
let n = 0;
let boss: User;

beforeEach(async () => {
  n++;
  await db.update(s.user).set({ defaultCollege: null });
  await db.delete(s.schoolOptions);
  await db.insert(s.schoolOptions).values({ id: "school_4cd", name: FIRST, sortOrder: 1 });
  boss = await superAdmin(`boss${n}@platform.example`);
});

async function superAdmin(email: string) {
  const u = await verifiedUser(email);
  await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, u.id));
  return u;
}
const register = (email: string, extra: object) =>
  authRequest("/sign-up/email", { body: { email, password: PASSWORD, name: "New Person", ...extra } });
const account = async (email: string) =>
  (await db.select().from(s.user).where(eq(s.user.email, email)))[0];
const setSchool = (u: User, defaultCollege: string | null) =>
  db.update(s.user).set({ defaultCollege }).where(eq(s.user.id, u.id));
const save = (u: User, body: object) =>
  call(saveProfile as never, u, none, { method: "PATCH", body });
const post = (body: unknown, who: User | null = boss) => call(add as never, who, none, { body });
const patch = (body: unknown, who: User | null = boss) =>
  call(change as never, who, none, { method: "PATCH", body });
const entries = () => db.select().from(s.schoolOptions).orderBy(s.schoolOptions.sortOrder);
const names = async () => (await entries()).map((e) => e.name);
const idOf = async (name: string) => (await entries()).find((e) => e.name === name)!.id;

/** The choices of one dropdown in rendered HTML, and the one that is selected. */
function dropdown(html: string, id: string) {
  const select = html.match(new RegExp(`<select[^>]*id="${id}"[^>]*>(.*?)</select>`, "s"))?.[1];
  if (select === undefined) throw new Error(`no dropdown ${id}`);
  const options = [...select.matchAll(/<option([^>]*)>(.*?)<\/option>/g)];
  return {
    options: options.map((o) => o[2]),
    selected: options.find((o) => o[1].includes("selected"))?.[2],
  };
}
async function signupDropdown(search: { tenant?: string; next?: string } = {}) {
  actAs(null);
  const props = findProps(await SignupPage({ searchParams: Promise.resolve(search) }), "SignupClient")
    ?? (await SignupPage({ searchParams: Promise.resolve(search) })).props;
  const html = renderToStaticMarkup(createElement(SignupClient, props as never));
  return dropdown(html, "college");
}
async function accountDropdown(u: User) {
  actAs(u);
  const props = findProps(await AccountPage({ searchParams: Promise.resolve({}) }), "AccountClient");
  return dropdown(renderToStaticMarkup(createElement(AccountClient, props as never)), "school");
}

describe("/platform", () => {
  it("opens for a super-admin and for nobody else, organizers of a school included", async () => {
    const t = await makeTenant(`platform${n}`);
    const cycle = await makeCycle(t.id);
    const admin = await verifiedUser(`school-admin${n}@school.edu`);
    await db.insert(s.tenantMemberships).values({ id: `tm_p${n}`, tenantId: t.id, userId: admin.id, role: "tenant_admin" });
    const organizer = await verifiedUser(`organizer${n}@school.edu`);
    await makeRole(cycle, organizer.email, "admin", { userId: organizer.id, acceptedAt: new Date() });
    const plain = await verifiedUser(`plain${n}@school.edu`);
    for (const [who, to] of [[admin, "/account"], [organizer, "/account"], [plain, "/account"], [null, "/login"]] as const) {
      actAs(who);
      await expect(PlatformPage()).rejects.toMatchObject({ digest: expect.stringContaining(`;${to}`) });
    }
    actAs(boss);
    expect(findProps(await PlatformPage(), "PlatformAdminClient")).toBeTruthy();
  });
});

describe("the migration", () => {
  it("puts in the 4CD entry and only adds", () => {
    const file = fs.readFileSync("drizzle/0009_school_list.sql", "utf8");
    expect(file).toContain(`'${FIRST}'`);
    expect(file).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|TRUNCATE)\b/);
  });
});

describe("sign-up", () => {
  it("shows the same list with and without a competition, with the only entry chosen", async () => {
    const t = await makeTenant(`schools${n}`, { colleges: DEFAULT_4CD_COLLEGES });
    for (const search of [{}, { tenant: t.slug }, { next: `/${t.slug}/apply` }]) {
      expect(await signupDropdown(search)).toEqual({ options: [FIRST], selected: FIRST });
    }
  });

  it("chooses nothing when there are several, and says so when there are none", async () => {
    await post({ name: "Laney College" });
    expect(await signupDropdown()).toEqual({
      options: ["Choose your school", FIRST, "Laney College"], selected: "Choose your school",
    });
    await db.update(s.schoolOptions).set({ isActive: false });
    expect((await signupDropdown()).options).toEqual(["No schools to choose from yet"]);
    expect((await register(`empty${n}@school.edu`, {})).status).toBe(200);
  });

  it("saves a school from the list", async () => {
    const email = `listed${n}@school.edu`;
    expect((await register(email, { defaultCollege: FIRST })).status).toBe(200);
    expect((await account(email)).defaultCollege).toBe(FIRST);
  });

  it.each(["Diablo Valley College", FIRST.toLowerCase(), ` ${FIRST}`, 7, [FIRST], { a: 1 }, true])(
    "refuses %j and makes no account",
    async (defaultCollege) => {
      const email = `unlisted${n}@school.edu`;
      const res = await register(email, { defaultCollege });
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/isn't on the list. Please choose one/);
      expect(await account(email)).toBeUndefined();
    }
  );

  it("refuses an entry taken out of use while the page was open", async () => {
    await patch({ action: "use", id: "school_4cd", isActive: false });
    expect((await register(`late${n}@school.edu`, { defaultCollege: FIRST })).status).toBe(400);
  });

  it("works by magic link, without a school even if one is sent", async () => {
    const email = `magic${n}@school.edu`;
    await authRequest("/sign-in/magic-link", { body: { email, callbackURL: "/", defaultCollege: "Anything" } });
    const res = await authRequest(lastLink(email));
    expect(cookieFrom(res)).not.toBe("");
    expect((await account(email)).defaultCollege).toBeNull();
  });
});

describe("the account", () => {
  it("shows the list, and an old text or an entry out of use as the choice now", async () => {
    const u = await signUp(`acc${n}@school.edu`);
    expect(await accountDropdown(u)).toEqual({
      options: ["Choose your school", FIRST], selected: "Choose your school",
    });
    await setSchool(u, "Old Text");
    expect(await accountDropdown(u)).toEqual({ options: ["Old Text", FIRST], selected: "Old Text" });
    await setSchool(u, FIRST);
    expect(await accountDropdown(u)).toEqual({ options: [FIRST], selected: FIRST });
    await patch({ action: "use", id: "school_4cd", isActive: false });
    expect(await accountDropdown(u)).toEqual({ options: [FIRST], selected: FIRST });
  });

  it("keeps an old text when something else is saved, until another is chosen", async () => {
    const u = await signUp(`old${n}@school.edu`);
    await setSchool(u, "Old Text");
    for (const body of [
      { name: "New Name" },
      { phoneNumber: "(925) 555-0142" },
      { name: "Again", defaultCollege: "Old Text" },
    ]) {
      expect((await save(u, body)).status).toBe(200);
      expect((await account(u.email)).defaultCollege).toBe("Old Text");
    }
    const res = await save(u, { name: "Not saved", defaultCollege: "Other Text" });
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(/isn't on the list/);
    expect(await account(u.email)).toMatchObject({ name: "Again", defaultCollege: "Old Text" });
    expect((await save(u, { defaultCollege: FIRST })).status).toBe(200);
    expect((await save(u, { defaultCollege: "Old Text" })).status).toBe(400);
    expect((await account(u.email)).defaultCollege).toBe(FIRST);
  });

  it("cannot get a school through the library's own update route", async () => {
    const u = await signUp(`lib${n}@school.edu`);
    for (const defaultCollege of ["Anything", FIRST, null]) {
      const res = await authRequest("/update-user", { cookie: u.cookie, body: { name: "X", defaultCollege } });
      expect(res.status).toBe(400);
    }
    expect((await account(u.email)).defaultCollege).toBeNull();
    expect((await authRequest("/update-user", { cookie: u.cookie, body: { name: "Y" } })).status).toBe(200);
  });
});

describe("changing the list", () => {
  it("is for super-admins with a verified address only", async () => {
    const plain = await verifiedUser(`plain${n}@school.edu`);
    const organizer = await verifiedUser(`org${n}@school.edu`);
    const t = await makeTenant(`org${n}`);
    await db.insert(s.tenantMemberships).values({
      id: `tm${n}`, tenantId: t.id, userId: organizer.id, role: "tenant_admin",
    });
    const unproven = await signUp(`unproven${n}@school.edu`);
    await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, unproven.id));
    const before = await entries();
    for (const who of [null, plain, organizer, unproven]) {
      expect((await post({ name: "Mine" }, who)).status).toBe(403);
      for (const body of [
        { action: "rename", id: "school_4cd", from: FIRST, name: "Mine" },
        { action: "move", id: "school_4cd", direction: "up" },
        { action: "use", id: "school_4cd", isActive: false },
      ]) {
        expect((await patch(body, who)).status).toBe(403);
      }
    }
    expect(await entries()).toEqual(before);
  });

  it("adds, and shows the new school at sign-up and on the platform page", async () => {
    const res = await post({ name: "  Laney \n College " });
    expect(res.status).toBe(201);
    expect(await names()).toEqual([FIRST, "Laney College"]);
    expect((await signupDropdown()).options).toContain("Laney College");
    actAs(boss);
    const props = findProps(await PlatformPage(), "PlatformAdminClient");
    expect(props?.initialSchools).toEqual(res.json.schools);
    expect(props?.initialOtherAccounts).toEqual(res.json.otherAccounts);
  });

  it.each(["", "   ", "x".repeat(161), 5, null])("refuses the name %j", async (name) => {
    expect((await post({ name })).status).toBe(400);
    expect(await names()).toEqual([FIRST]);
  });

  it("never has two entries with the same name", async () => {
    await post({ name: "Laney College" });
    expect((await post({ name: "LANEY college" })).json.error).toBe("That school is already on the list.");
    const id = await idOf("Laney College");
    expect((await patch({ action: "rename", id, from: "Laney College", name: FIRST })).status).toBe(409);
    await patch({ action: "use", id, isActive: false });
    expect((await post({ name: "Laney College" })).json.error).toMatch(/out of use. Put it back/);
    // Correcting capitals in an entry's own name is not a second entry.
    expect((await patch({ action: "rename", id, from: "Laney College", name: "LANEY College" })).status).toBe(200);
  });

  it("a rename reaches the accounts that have it, and no others", async () => {
    const has = await signUp(`has${n}@school.edu`);
    const other = await signUp(`other${n}@school.edu`);
    await setSchool(has, FIRST);
    await setSchool(other, "4CD");
    const res = await patch({ action: "rename", id: "school_4cd", from: FIRST, name: "4CD Colleges" });
    expect(res.json.schools).toEqual([
      { id: "school_4cd", name: "4CD Colleges", isActive: true, accounts: 1 },
    ]);
    expect((await account(has.email)).defaultCollege).toBe("4CD Colleges");
    expect((await account(other.email)).defaultCollege).toBe("4CD");
  });

  it("taking an entry out of use leaves it on the accounts, and it can come back", async () => {
    const u = await signUp(`keeps${n}@school.edu`);
    await setSchool(u, FIRST);
    await patch({ action: "use", id: "school_4cd", isActive: false });
    expect((await save(u, { name: "Same School" })).status).toBe(200);
    expect((await account(u.email)).defaultCollege).toBe(FIRST);
    await patch({ action: "use", id: "school_4cd", isActive: true });
    expect((await signupDropdown()).options).toEqual([FIRST]);
  });

  it("moves entries, and stays put at the ends", async () => {
    await post({ name: "B" });
    await post({ name: "C" });
    const c = await idOf("C");
    await patch({ action: "move", id: c, direction: "down" });
    expect(await names()).toEqual([FIRST, "B", "C"]);
    await patch({ action: "move", id: c, direction: "up" });
    await patch({ action: "move", id: c, direction: "up" });
    await patch({ action: "move", id: c, direction: "up" });
    expect(await names()).toEqual(["C", FIRST, "B"]);
    expect((await patch({ action: "move", id: "gone", direction: "up" })).status).toBe(404);
  });

  it("two super-admins at once: nothing is lost, and no rename goes unseen", async () => {
    const second = await superAdmin(`second${n}@platform.example`);
    // Both have the school, so each rename also changes the other super-admin's account.
    await setSchool(boss, FIRST);
    await setSchool(second, FIRST);
    const adds = await Promise.all(
      ["A", "B", "C", "D", "A"].map((name, i) => post({ name }, i % 2 ? second : boss))
    );
    expect(adds.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 409]);
    const orders = (await entries()).map((e) => e.sortOrder);
    expect(new Set(orders).size).toBe(5);

    const renames = await Promise.all([
      patch({ action: "rename", id: "school_4cd", from: FIRST, name: "One" }),
      patch({ action: "rename", id: "school_4cd", from: FIRST, name: "Two" }, second),
    ]);
    expect(renames.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(renames.find((r) => r.status === 409)!.json.error).toMatch(/Someone else has renamed/);
    const [first] = await entries();
    for (const u of [boss, second]) {
      expect((await account(u.email)).defaultCollege).toBe(first.name);
    }
  });

  it("does not deadlock with people saving their profiles", async () => {
    const people = await Promise.all([1, 2, 3].map((i) => signUp(`busy${n}-${i}@school.edu`)));
    for (const u of [...people, boss]) await setSchool(u, FIRST);
    let from = FIRST;
    for (let i = 0; i < 5; i++) {
      const name = `Name ${i}`;
      const all = await Promise.all([
        patch({ action: "rename", id: "school_4cd", from, name }),
        ...[...people, boss].map((u) => save(u, { name: `Person ${i}` })),
      ]);
      expect(all.map((r) => r.status)).toEqual(all.map(() => 200));
      from = name;
    }
    for (const u of people) expect((await account(u.email)).defaultCollege).toBe(from);
  });

  it("a second entry with the same name is refused by the database too", async () => {
    await expect(
      db.insert(s.schoolOptions).values({ id: "again", name: FIRST.toUpperCase(), sortOrder: 9 })
    ).rejects.toThrow();
    const { rows } = await db.execute(sql`SELECT count(*)::int AS n FROM school_options`);
    expect(rows[0].n).toBe(1);
  });
});

describe("the counts", () => {
  it("cover every account once, and show no names", async () => {
    const all = (await db.select().from(s.user)).length;
    const at: [string, string | null][] = [
      ["here", FIRST], ["old", "Old Text"], ["case", FIRST.toLowerCase()], ["blank", ""], ["none", null],
    ];
    for (const [name, school] of at) await setSchool(await signUp(`${name}${n}@school.edu`), school);
    actAs(boss);
    const props = findProps(await PlatformPage(), "PlatformAdminClient")!;
    expect(props.initialSchools).toMatchObject([{ name: FIRST, accounts: 1 }]);
    expect(props.initialOtherAccounts).toEqual({ none: all + 2, unlisted: 2 });
    const html = renderToStaticMarkup(createElement(PlatformAdminClient, props as never));
    expect(html).toContain(`No school chosen: ${all + 2} account(s)`);
    expect(html).toContain("isn&#x27;t on this list: 2 account(s)");
    for (const [name] of at) expect(html).not.toContain(`${name}${n}@`);

    // Out of use still counts as on the list, and a new entry takes over an old text.
    const out = await patch({ action: "use", id: "school_4cd", isActive: false });
    expect(out.json.otherAccounts).toEqual(props.initialOtherAccounts);
    const added = await post({ name: "Old Text" });
    expect(added.json.otherAccounts).toEqual({ none: all + 2, unlisted: 1 });
    expect(added.json.schools).toMatchObject([{ accounts: 1 }, { name: "Old Text", accounts: 1 }]);
  });
});

describe("the application form", () => {
  const colleges = DEFAULT_4CD_COLLEGES.map((c) => c.name);
  async function form(u: User, slug: string, id?: string) {
    actAs(u);
    const page = id
      ? await EditPage({ params: Promise.resolve({ tenant: slug, id }) })
      : await ApplyPage({ params: Promise.resolve({ tenant: slug }) });
    const props = findProps(page, "ApplicationFormClient");
    return renderToStaticMarkup(createElement(ApplicationFormClient, props as never));
  }
  async function competition() {
    const t = await makeTenant(`form${n}`, { colleges: DEFAULT_4CD_COLLEGES });
    return { t, cycle: await makeCycle(t.id) };
  }

  it.each([FIRST, "Old Text", "Diablo Valley College", null])(
    "chooses no college for an account with %j",
    async (school) => {
      const { t } = await competition();
      const u = await signUp(`form${n}@school.edu`);
      await setSchool(u, school);
      const html = await form(u, t.slug);
      expect(dropdown(html, "lead-college")).toEqual({
        options: ["Choose a college", ...colleges], selected: "Choose a college",
      });
      expect(html).not.toContain(FIRST);
    }
  );

  it("chooses the college of a competition that has only one", async () => {
    const t = await makeTenant(`one${n}`);
    await makeCycle(t.id);
    const u = await signUp(`one${n}@school.edu`);
    expect(dropdown(await form(u, t.slug), "lead-college")).toEqual({ options: ["DVC"], selected: "DVC" });
  });

  it("saves a draft without a college, but does not submit it", async () => {
    const { t } = await competition();
    const u = await signUp(`draft${n}@school.edu`);
    const p = { tenant: t.slug };
    const made = await call(createApp, u, p, {
      body: { businessName: "Cart", college: "", enrollmentType: "credit" },
    });
    expect(made.status).toBe(201);
    const id = made.json.application.id;
    await db.update(s.applications)
      .set({ initialDeckUrl: "/api/uploads/x", summary: "S", ideaDescription: "I" })
      .where(eq(s.applications.id, id));
    const ready = { courseEnrolledConfirmed: true, ipAgreementConfirmed: true, submit: true };
    const submit = (body: object) =>
      call(saveApp, u, { ...p, id }, { method: "PATCH", body: { ...ready, ...body } });
    const refused = await submit({ college: "" });
    expect(refused.status).toBe(400);
    expect(refused.json.fieldErrors).toEqual({ college: "Lead applicant college is required." });
    expect((await submit({ college: colleges[2] })).json.application).toMatchObject({
      status: "submitted", college: colleges[2],
    });
    expect((await submit({ college: "" })).status).toBe(400);
  });

  it.each(["draft", "submitted"] as const)("keeps the college of a %s entry", async (status) => {
    const { t, cycle } = await competition();
    const u = await signUp(`kept${n}@school.edu`);
    await setSchool(u, FIRST);
    for (const college of [colleges[3], "A Former College"]) {
      const app = await makeApp(cycle, u.id, { status, college });
      expect(dropdown(await form(u, t.slug, app.id), "lead-college").selected).toBe(college);
    }
  });
});
