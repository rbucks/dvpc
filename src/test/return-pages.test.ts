import { beforeAll, describe, expect, it } from "vitest";
import LoginPage from "@/app/login/page";
import SignupPage from "@/app/signup/page";
import VerifyPhonePage from "@/app/verify-phone/page";
import { GET as shorthand } from "@/app/api/tenant-redirect/route";
import { actAs, authRequest, BASE, call, cookieFrom, findProps, lastLink, makeTenant, PASSWORD, signUp, verifiedUser } from "./helpers";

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
  // better-auth lets these three through. A browser opens each as a page on this site.
  const staysHere = ["/%255Cevil.example", "/%252Fevil.example", "/..//evil.example"].includes(callbackURL);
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
      if (!staysHere) expect(status, path).toBe(403);
    }
    // The link that was sent, with its return address changed.
    const link = new URL(lastLink(email));
    link.searchParams.set("callbackURL", callbackURL);
    const opened = await authRequest(String(link));
    expect(goesTo(opened)).toBe(BASE);
    if (!staysHere) expect(cookieFrom(opened)).toBe("");
  });
});

it.each(ELSEWHERE)("the short address resolver does not go to %j", async (to) => {
  const res = await call(shorthand as never, null, {}, { search: `?to=${encodeURIComponent(to)}&qs=${encodeURIComponent(`?next=${to}`)}` });
  expect(new URL(res.res.headers.get("location")!).origin).toBe(BASE);
});
