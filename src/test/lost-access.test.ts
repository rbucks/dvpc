import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";
import {
  actAs, authRequest, BASE, cookieFrom, db, eq, findProps, lastLink, makeTenant, PASSWORD, s,
  signIn, signUp,
} from "./helpers";

vi.mock("next/font/google", () => {
  const font = () => ({ variable: "" });
  return { Anton: font, Archivo: font, Archivo_Narrow: font };
});

const page = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => page.path,
}));

type Visitor = { cookie: string } | null;
const PHONE = "+19255550142";
const NEW_PASSWORD = "the-owner-chose-this";
let n = 0;
beforeAll(async () => {
  await makeTenant("lost");
});

/** What the page frame shows this visitor above any page, as text. Empty is no notice. */
async function notice(visitor: Visitor): Promise<string> {
  actAs(visitor);
  const props = findProps(await RootLayout({ children: null }), "LostAccessNotice");
  if (!props) return "";
  const { LostAccessNotice } = await import("@/components/LostAccessNotice");
  return renderToStaticMarkup(createElement(LostAccessNotice, props as never))
    .replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
}

async function newAccount(phone?: string) {
  const email = `lost${++n}@school.edu`;
  const first = await signUp(email);
  if (phone) await db.update(s.user).set({ phoneNumber: phone }).where(eq(s.user.id, first.id));
  return { email, id: first.id, first, link: lastLink(email) };
}
const open = async (link: string, cookie?: string) => {
  const res = await authRequest(link, { cookie });
  return { res, visitor: { cookie: cookieFrom(res) } };
};
async function signInLink(email: string, callbackURL = "/") {
  await authRequest("/sign-in/magic-link", { body: { email, callbackURL } });
  return lastLink(email);
}
async function setPassword(email: string) {
  const asked = await authRequest("/request-password-reset", { body: { email, redirectTo: "/reset-password" } });
  expect(asked.status).toBe(200);
  const landed = await authRequest(lastLink(email));
  const page = new URL(landed.headers.get("location")!, BASE);
  expect(page.pathname).toBe("/reset-password");
  const done = await authRequest("/reset-password", {
    body: { token: page.searchParams.get("token"), newPassword: NEW_PASSWORD },
  });
  expect(done.status).toBe(200);
}

const SIGNED_IN = "Your email address is confirmed and you are signed in.";

it("tells someone who opened the link elsewhere what was removed, and how to put it back", async () => {
  const { link, first, id } = await newAccount(PHONE);
  const { visitor } = await open(link);
  const said = await notice(visitor);
  expect(said).toContain(SIGNED_IN);
  expect(said).toContain("we removed the password and phone number entered before that");
  expect(said).toContain("Set a new password");
  expect(said).toContain("Email me a link to set a password");
  expect(said).toContain("add your phone number again on your account page");
  // The browser that signed up has no session any more, and is told nothing.
  expect(await notice(first)).toBe("");
  // Nothing about the protection changed.
  expect(await db.select().from(s.account).where(eq(s.account.userId, id))).toEqual([]);
  expect((await db.select().from(s.user).where(eq(s.user.id, id)))[0].phoneNumber).toBeNull();
});

it("speaks only of the password when there was no phone number", async () => {
  const { visitor } = await open((await newAccount()).link);
  const said = await notice(visitor);
  expect(said).toContain("we removed the password entered before that");
  expect(said).not.toContain("phone");
});

it("says it too when a sign-in link was the first to prove the address", async () => {
  const { email } = await newAccount(PHONE);
  const { visitor } = await open(await signInLink(email));
  expect(await notice(visitor)).toContain("password and phone number");
});

it.each(["/", "/invite/abc", "/lost/dashboard?emailVerified=1", "/lost/judge", "/account"])(
  "puts nothing in the address, a cookie or a header on the way to %s",
  async (callbackURL) => {
    const lost = await newAccount(PHONE);
    const kept = await newAccount();
    const answers = [];
    for (const [who, cookie] of [[lost, undefined], [kept, kept.first.cookie]] as const) {
      const link = new URL(who.link);
      link.searchParams.set("callbackURL", callbackURL);
      const { res } = await open(String(link), cookie);
      expect(new URL(res.headers.get("location")!, BASE).href).toBe(BASE + callbackURL);
      answers.push({
        cookies: res.headers.getSetCookie().map((c) => c.split("=")[0]),
        headers: [...res.headers.keys()].sort(),
      });
    }
    expect(answers[0]).toEqual(answers[1]);
  }
);

it("the way to a new password works, and the notice then ends", async () => {
  const { email, link } = await newAccount(PHONE);
  const { visitor } = await open(link);
  expect((await signIn(email)).status).toBe(401);
  await setPassword(email);
  expect(await notice(visitor)).toBe("");
  const back = await signIn(email, NEW_PASSWORD);
  expect(back.status).toBe(200);
  expect(await notice(back)).toBe("");
});

it("does not offer the link on the page that the link opens", async () => {
  const { visitor } = await open((await newAccount(PHONE)).link);
  page.path = "/reset-password";
  expect(await notice(visitor)).toBe("");
  page.path = "/";
  expect(await notice(visitor)).toContain(SIGNED_IN);
});

it("stops speaking of each thing once it is back", async () => {
  const { id, link } = await newAccount(PHONE);
  const { visitor } = await open(link);
  await db.update(s.user).set({ phoneNumber: PHONE }).where(eq(s.user.id, id));
  expect(await notice(visitor)).not.toContain("phone");
  await db.update(s.user).set({ phoneNumber: null }).where(eq(s.user.id, id));
  await db.insert(s.account).values({
    id: `acc_${id}`, accountId: id, providerId: "credential", userId: id, password: "hash",
  });
  const said = await notice(visitor);
  expect(said).toContain("we removed the phone number entered before that");
  expect(said).not.toContain("password");
});

it("says nothing to people who lost nothing", async () => {
  // The browser that signed up, also on a second click.
  const same = await newAccount(PHONE);
  await open(same.link, same.first.cookie);
  expect(await notice(same.first)).toBe("");
  await open(same.link, same.first.cookie);
  expect(await notice(same.first)).toBe("");
  expect((await signIn(same.email, PASSWORD)).status).toBe(200);

  // A normal sign-in link, with a password and without an account before it.
  expect(await notice((await open(await signInLink(same.email))).visitor)).toBe("");
  const fresh = await open(await signInLink(`fresh${n}@school.edu`));
  expect(fresh.visitor.cookie).not.toBe("");
  expect(await notice(fresh.visitor)).toBe("");

  // A password set with an emailed link before the first link is opened elsewhere.
  const reset = await newAccount();
  await setPassword(reset.email);
  const late = await open(reset.link);
  expect(await notice(late.visitor)).toBe("");
  expect(await notice(await signIn(reset.email, NEW_PASSWORD))).toBe("");
});

it("a second click elsewhere signs nobody in and says nothing", async () => {
  const { link } = await newAccount(PHONE);
  await open(link);
  const again = await open(link);
  expect(again.visitor.cookie).toBe("");
  expect(await notice(again.visitor)).toBe("");
});

it("shows it only to the session that the link opened", async () => {
  const { email, link } = await newAccount(PHONE);
  const { visitor } = await open(link);
  const stranger = await signUp(`other${n}@school.edu`);
  const later = await open(await signInLink(email));
  for (const who of [null, stranger, later.visitor, { cookie: `${visitor.cookie}x` }]) {
    expect(await notice(who)).toBe("");
  }
  await db.update(s.verification).set({ expiresAt: new Date(Date.now() - 1000) });
  expect(await notice(visitor)).toBe("");
});

it("still signs people in when it cannot be kept", async () => {
  const { link } = await newAccount(PHONE);
  const real = db.insert.bind(db);
  const insert = vi.spyOn(db, "insert").mockImplementation(((table: never) =>
    table === s.verification ? { values: () => Promise.reject(new Error("down")) } : real(table)) as never);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { visitor } = await open(link);
  insert.mockRestore();
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
  expect(visitor.cookie).not.toBe("");
  expect(await notice(visitor)).toBe("");
});
