import { beforeAll, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";
import SignupPage from "@/app/signup/page";
import VerifyPhonePage from "@/app/verify-phone/page";
import { GET as shorthand } from "@/app/api/tenant-redirect/route";
import { actAs, authRequest, BASE, call, cookieFrom, findProps, lastLink, makeTenant, PASSWORD, signUp, verifiedUser } from "./helpers";

// Codes are turned off in the app. This keeps their code tested.
vi.mock("@/lib/phone-codes", () => ({ PHONE_CODES_ON: true }));

const ELSEWHERE = [
  "/\\evil.example", "//evil.example", "/%5Cevil.example", "/%255Cevil.example", "/%2Fevil.example", "/%252Fevil.example",
  "/\t/evil.example", "/\n/evil.example", "/..//evil.example", "https://evil.example", "javascript:alert(1)",
];
type Search = Promise<Record<string, string>>;
let user: Awaited<ReturnType<typeof verifiedUser>>;
beforeAll(async () => {
  await makeTenant("back");
  user = await verifiedUser("back@school.edu");
});

const pages = {
  "sign-in": [LoginPage, "LoginClient", "/back/dashboard"],
  "sign-up": [SignupPage, "SignupClient", "/back/apply"],
  "phone verification": [VerifyPhonePage, "VerifyPhoneClient", "/back/apply"],
} as const;
describe.each(Object.entries(pages))("after %s", (_name, [Page, client, home]) => {
  const nextUrl = async (search: Record<string, string>) => {
    actAs(user);
    const page = Page as (p: { searchParams: Search }) => Promise<unknown>;
    return findProps(await page({ searchParams: Promise.resolve(search) }), client)?.nextUrl;
  };
  it("goes to the page on this site that was asked for", async () => {
    expect(await nextUrl({ next: "/back/vote?x=1", tenant: "back" })).toBe("/back/vote?x=1");
  });
  it.each(ELSEWHERE)("does not go to %j", async (next) => {
    expect(await nextUrl({ next, tenant: "back" })).toBe(home);
    expect(await nextUrl({ next })).toBe("/account");
  });
});

it("someone sent to sign in before phone verification keeps only a safe page", async () => {
  actAs(null);
  const error = await VerifyPhonePage({ searchParams: Promise.resolve({ next: "/\\evil.example", tenant: "back" }) }).catch((e) => e);
  expect(error.digest).toContain("/login?next=%2Fverify-phone");
  expect(error.digest).not.toContain("evil");
});

describe.each(ELSEWHERE)("a return address in an emailed link: %j", (callbackURL) => {
  const goesTo = (res: Response) => new URL(res.headers.get("location") ?? "/", BASE).origin;
  it("cannot lead to another site", async () => {
    const email = `m${ELSEWHERE.indexOf(callbackURL)}@school.edu`;
    const { cookie } = await signUp(email);
    for (const [path, body] of [
      ["/sign-in/magic-link", { email, callbackURL }],
      ["/send-verification-email", { email, callbackURL }],
      ["/sign-in/email", { email, password: PASSWORD, callbackURL }],
      ["/request-password-reset", { email, redirectTo: callbackURL }],
    ] as const) {
      const { status } = await authRequest(path, { body, cookie });
      expect(status, path).toBe(403);
    }
    // The link that was sent, with its return address changed.
    const link = new URL(lastLink(email));
    link.searchParams.set("callbackURL", callbackURL);
    const opened = await authRequest(String(link));
    expect(goesTo(opened)).toBe(BASE);
    expect(cookieFrom(opened)).toBe("");
  });

  // An out-of-date link sends people on by a different way.
  it.each(["/verify-email", "/magic-link/verify", "/reset-password/old"])("cannot lead there from an out-of-date %s link", async (path) => {
    for (const field of ["callbackURL", "errorCallbackURL", "newUserCallbackURL"]) {
      for (const address of [callbackURL, `/x/../${callbackURL}`, `${BASE}${callbackURL}`]) {
        const query = new URLSearchParams({ token: "old", callbackURL: "/", [field]: address });
        expect(goesTo(await authRequest(`${path}?${query}`)), `${field} ${address}`).toBe(BASE);
      }
    }
  });
});

it("control: out-of-date and working links still lead to pages on this site", async () => {
  const old = await authRequest("/verify-email?token=old&callbackURL=%2Fback%2Fjudge%3Fx%3D1");
  expect(new URL(old.headers.get("location")!, BASE).href).toMatch(`${BASE}/back/judge?x=1&error=`);
  const email = "works@school.edu";
  for (const callbackURL of ["/back/dashboard?emailVerified=1", `${BASE}/back/dashboard`]) {
    expect((await authRequest("/sign-in/magic-link", { body: { email, callbackURL } })).status).toBe(200);
    const opened = await authRequest(lastLink(email));
    expect(new URL(opened.headers.get("location")!, BASE).href).toBe(new URL(callbackURL, BASE).href);
    expect(cookieFrom(opened)).not.toBe("");
  }
});

it.each(ELSEWHERE)("the short address resolver does not go to %j", async (to) => {
  const res = await call(shorthand as never, null, {}, { search: `?to=${encodeURIComponent(to)}&qs=${encodeURIComponent(`?next=${to}`)}` });
  expect(new URL(res.res.headers.get("location")!).origin).toBe(BASE);
});
