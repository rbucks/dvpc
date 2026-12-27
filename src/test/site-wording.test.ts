import fs from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AccountPage from "@/app/account/page";
import ScreenPage from "@/app/[tenant]/screen/page";
import SignupPage from "@/app/signup/page";
import { PATCH as saveProfile } from "@/app/api/account/profile/route";
import { POST as createSchool } from "@/app/api/platform/tenants/route";
import { GET as listCycles } from "@/app/api/tenants/[tenant]/admin/cycles/route";
import { GET as publicInfo } from "@/app/api/tenants/[tenant]/public/route";
import { AccountClient } from "@/components/AccountClient";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";
import { MarketingSite } from "@/components/MarketingSite";
import { ScreenerWorkspaceClient } from "@/components/ScreenerWorkspaceClient";
import ApplyPage from "@/app/[tenant]/apply/page";
import {
  buildGenericTenantMarketingContent, DEFAULT_4CD_MARKETING_CONTENT, type TenantMarketingContent,
} from "@/lib/domain/tenant";
import {
  actAs, authRequest, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, PASSWORD,
  renderedText, s, signUp, verifiedUser,
} from "./helpers";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {} }),
}));

// What the first version of the app stored. Written out here, so that it can't follow the code.
const OLD_TIMELINE =
  "Two screeners review each application. The 10 teams with the highest scores advance and submit a final deck. They can also submit an optional one-minute public YouTube video.";
const OLD_ENTRIES =
  "Yes, you can submit multiple applications. You can pitch only once at the final, on your own or with a team. If more than one of your entries makes the top 10, choose one to present in your dashboard.";
const OLD_OWNERSHIP =
  "Yes. You retain 100% ownership of your venture, IP, and equity. The competition takes no equity, no fees, and no rights to your work. You grant us the right to use your name, logo, and pitch summary for promotional purposes only.";
const OLD = [OLD_TIMELINE, OLD_ENTRIES, OLD_OWNERSHIP];
const PROMOTION = "team or business name, logo, summary, founders' names, college, and video link";
const NEW = [
  "The organizers choose the 10 finalists with those scores in view.",
  "If more than one of your entries is chosen for the final",
  `You grant us the right to use your ${PROMOTION} for promotional purposes only.`,
];
const RANKED = /blind|highest scor|top 10|teams advance|who advances/i;

let n = 0;
/** A school whose saved texts have these answers and this timeline. */
async function school(timeline: string[], answers: string[]) {
  const slug = `words${++n}`;
  const faqs = answers.map((answer, i) => ({ question: `Question ${i}?`, answer }));
  const tenant = await makeTenant(slug, { marketingContent: { ...DEFAULT_4CD_MARKETING_CONTENT, faqs } });
  const cycle = await makeCycle(tenant.id, {
    timeline: timeline.map((description) => ({ dateLabel: "Nov 5", subLabel: "", title: "Named", description })),
  });
  const boss = await verifiedUser(`boss-${slug}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  return { slug, tenant, cycle, boss };
}
/** One line of text, as a reader sees it. */
const flat = (node: unknown) => renderedText(node).replace(/\s+/g, " ");
/** Everywhere the saved texts are shown. */
async function shown({ slug, tenant, boss }: Awaited<ReturnType<typeof school>>) {
  actAs(null);
  const p = { tenant: slug };
  return {
    homepage: flat(await MarketingSite({ tenant })),
    api: JSON.stringify((await call(publicInfo, null, p)).json),
    console: JSON.stringify((await call(listCycles, boss, p)).json),
  };
}

it("shows the new wording where the old text is stored, and changes nothing in the database", async () => {
  const at = await school([OLD_TIMELINE], [OLD_ENTRIES, OLD_OWNERSHIP]);
  const pages = await shown(at);
  for (const text of [pages.homepage, pages.api]) {
    for (const line of NEW) expect(text).toContain(line);
    for (const line of OLD) expect(text).not.toContain(line);
    expect(text).not.toMatch(RANKED);
  }
  expect(pages.console).toContain(NEW[0]);
  expect(pages.console).not.toContain(OLD_TIMELINE);
  const [stored] = await db.select().from(s.tenants).where(eq(s.tenants.slug, at.slug));
  expect(stored.marketingContent.faqs.map((f) => f.answer)).toEqual([OLD_ENTRIES, OLD_OWNERSHIP]);
});

it("leaves a text alone that an organizer has changed, even a little", async () => {
  const edited = OLD.map((text) => `${text} Ask us.`);
  const pages = await shown(await school([edited[0], "Our own words."], edited.slice(1)));
  for (const line of edited) expect(pages.homepage).toContain(line);
  expect(pages.homepage).toContain("Our own words.");
  for (const line of NEW) expect(pages.homepage).not.toContain(line);
});

it("works with none of these texts stored, and adds none", async () => {
  const pages = await shown(await school([], []));
  for (const line of [...NEW, ...OLD]) expect(pages.homepage).not.toContain(line);
});

it("puts the new wording in new databases", () => {
  const seed = fs.readFileSync("src/db/seed.ts", "utf8");
  expect(seed).toContain(NEW[0]);
  const answers = (c: TenantMarketingContent) => c.faqs.map((f) => f.answer).join("\n");
  const ours = answers(DEFAULT_4CD_MARKETING_CONTENT);
  for (const line of NEW.slice(1)) expect(ours).toContain(line);
  const other = answers(buildGenericTenantMarketingContent({ name: "X", shortName: "X", contactEmail: "x@x.example" }));
  for (const text of [seed, ours, other]) expect(text).not.toMatch(RANKED);
});

it("the homepage says who sees the scores and who chooses", async () => {
  const { homepage } = await shown(await school([], []));
  expect(homepage).not.toMatch(RANKED);
  expect(homepage).not.toMatch(/\bTop\b/);
  expect(homepage.match(/without seeing each other's scores|don't see each other's scores/g)).toHaveLength(3);
  expect(homepage).toContain("The organizers choose the finalists with those scores in view.");
  expect(homepage).toContain("make the final decision on all winners");
});

it("the screener page calls nothing blind, and still shows team names", async () => {
  const { slug, tenant, cycle } = await school([], []);
  const screener = await verifiedUser(`scr-${slug}@school.edu`);
  await makeRole(cycle, screener.email, "screener", { userId: screener.id });
  const page = async () => {
    actAs(screener);
    const props = findProps(await ScreenPage({ params: Promise.resolve({ tenant: slug }) }), "ScreenerWorkspaceClient");
    return renderToStaticMarkup(createElement(ScreenerWorkspaceClient, props as never));
  };
  const empty = await page();
  const app = await makeApp(cycle, screener.id, { status: "under_review" });
  await db.insert(s.screeningAssignments).values({
    id: `sa-${slug}`, tenantId: tenant.id, cycleId: cycle.id, applicationId: app.id, screenerUserId: screener.id,
  });
  const full = await page();
  for (const html of [empty, full]) expect(html).not.toMatch(/blind/i);
  expect(full).toContain("Delta Grounds");
  expect(full).toContain("Founder Person");
  expect(full).toContain("Other screeners&#x27; scores are hidden");
});

it("the application form names the same list as the FAQ, and stored confirmations stay", async () => {
  const { slug, cycle } = await school([], []);
  const u = await signUp(`form-${slug}@school.edu`);
  const before = await makeApp(cycle, u.id, { status: "submitted" });
  actAs(u);
  const props = findProps(await ApplyPage({ params: Promise.resolve({ tenant: slug }) }), "ApplicationFormClient");
  const html = renderToStaticMarkup(createElement(ApplicationFormClient, props as never));
  expect(html.replaceAll("&#x27;", "'").replace(/\s+/g, " ")).toContain(`grant promotional rights for my ${PROMOTION}.`);
  expect(await db.select().from(s.applications).where(eq(s.applications.id, before.id))).toEqual([before]);
});

it("the slides send nothing to Google Analytics and keep their fonts", () => {
  const slides = fs.readFileSync("public/slides/index.html", "utf8");
  expect(slides).not.toMatch(/googletagmanager|google-analytics|gtag|dataLayer/i);
  expect(slides).toContain("fonts.googleapis.com");
  expect(slides).toMatch(/^<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">/);
});

it("no page asks for a city or shows one, and the server saves none", async () => {
  const email = `city${++n}@school.edu`;
  const made = await authRequest("/sign-up/email", { body: { email, password: PASSWORD, name: "New Person", city: "Concord" } });
  expect(made.status).toBe(200);
  const row = async (address: string) => (await db.select().from(s.user).where(eq(s.user.email, address)))[0];
  expect((await row(email)).city).toBeNull();

  const u = await signUp(`has-${email}`);
  await db.update(s.user).set({ city: "Oldtown" }).where(eq(s.user.id, u.id));
  // A page opened before this version still sends it.
  const saved = await call(saveProfile as never, u, {} as never, { method: "PATCH", body: { name: "Changed", city: "Concord" } });
  expect(saved.status).toBe(200);
  await authRequest("/update-user", { cookie: u.cookie, body: { name: "Again", city: "Concord" } });
  expect(await row(u.email)).toMatchObject({ name: "Again", city: "Oldtown" });

  actAs(u);
  const props = findProps(await AccountPage({ searchParams: Promise.resolve({}) }), "AccountClient");
  const html = renderToStaticMarkup(createElement(AccountClient, props as never));
  expect(html + JSON.stringify(props)).not.toMatch(/\bcity\b|Oldtown/i);
  actAs(null);
  expect(renderToStaticMarkup(await SignupPage({ searchParams: Promise.resolve({}) }))).not.toMatch(/\bcity\b/i);
});

it.each(["privacy", "terms", "Privacy"])("no new school can take the handle %s", async (slug) => {
  const boss = await verifiedUser(`handles${++n}@school.edu`);
  await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, boss.id));
  const res = await call(createSchool as never, boss, {} as never, { body: { slug, name: "Taken", shortName: "Taken" } });
  expect(res.status).toBe(400);
  expect(res.json.error).toContain("not a reserved path");
});
