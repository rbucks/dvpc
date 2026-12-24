import { beforeAll, describe, expect, it } from "vitest";
import { authRequest, BASE, lastLink, makeTenant, PASSWORD } from "./helpers";

const DOMAIN = "pitch.laney.edu";

beforeAll(async () => {
  await makeTenant("laney", { customDomain: DOMAIN });
  await makeTenant("wild", { customDomain: "*" });
});

/** Headers a browser sends with a same-origin fetch, which trigger the origin check. */
const browser = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" };
let n = 0;
const newEmail = () => `person${++n}@student.edu`;

function post(path: string, body: unknown, origin: string, host: string, extra = {}) {
  return authRequest(path, { body, origin, host, headers: { ...browser, ...extra } });
}
const signup = (email: string, origin: string, host: string, extra = {}) =>
  post("/sign-up/email", { email, password: PASSWORD, name: "Kai" }, origin, host, extra);

describe("password sign-in on a school's own domain", () => {
  it.each([
    ["the configured domain", DOMAIN],
    ["its www form", `www.${DOMAIN}`],
  ])("signs up and signs in on %s", async (_label, host) => {
    const email = newEmail();
    expect((await signup(email, `https://${host}`, host)).status).toBe(200);
    const signedIn = await post(
      "/sign-in/email", { email, password: PASSWORD }, `https://${host}`, host
    );
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.getSetCookie().join()).toContain("session_token");
  });

  it("works behind a proxy that passes the domain in x-forwarded-host", async () => {
    const res = await signup(newEmail(), `https://${DOMAIN}`, "internal.host", {
      "x-forwarded-host": DOMAIN,
    });
    expect(res.status).toBe(200);
  });

  it("still works on the main site", async () => {
    expect((await signup(newEmail(), BASE, "www.4cdpitch.com")).status).toBe(200);
  });
});

describe("origins that stay rejected", () => {
  it.each([
    ["an unknown site calling the main host", "https://evil.example", "www.4cdpitch.com"],
    ["an unknown site calling the school's domain", "https://evil.example", DOMAIN],
    ["a domain no school has configured", "https://evil.example", "evil.example"],
    ["a subdomain of the school's domain", `https://evil.${DOMAIN}`, `evil.${DOMAIN}`],
    ["the school's domain over plain http from another host", `http://${DOMAIN}`, "www.4cdpitch.com"],
    ["the school's domain calling the main host", `https://${DOMAIN}`, "www.4cdpitch.com"],
    ["a wildcard host", "https://evil.example", "*"],
  ])("rejects %s", async (_label, origin, host) => {
    expect((await signup(newEmail(), origin, host)).status).toBe(403);
  });
});

describe("links emailed to someone using the school's domain", () => {
  it("completes a password reset started there", async () => {
    const email = newEmail();
    await signup(email, `https://${DOMAIN}`, DOMAIN);
    const asked = await post(
      "/request-password-reset",
      { email, redirectTo: "/reset-password?tenant=laney" },
      `https://${DOMAIN}`, DOMAIN
    );
    expect(asked.status).toBe(200);
    const opened = await authRequest(lastLink(email));
    const target = new URL(opened.headers.get("location")!, BASE);
    expect(target.origin + target.pathname).toBe(`${BASE}/reset-password`);
    const done = await post(
      "/reset-password",
      { token: target.searchParams.get("token"), newPassword: "a-brand-new-password" },
      BASE, "www.4cdpitch.com"
    );
    expect(done.status).toBe(200);
    const again = await post(
      "/sign-in/email", { email, password: "a-brand-new-password" }, `https://${DOMAIN}`, DOMAIN
    );
    expect(again.status).toBe(200);
  });

  it("does not hand a reset token to a school's domain", async () => {
    const email = newEmail();
    await signup(email, BASE, "www.4cdpitch.com");
    const fromMain = await post(
      "/request-password-reset",
      { email, redirectTo: `https://${DOMAIN}/steal` }, BASE, "www.4cdpitch.com"
    );
    expect(fromMain.status).toBe(403);
    const asked = await post(
      "/request-password-reset",
      { email, redirectTo: `https://${DOMAIN}/steal` }, `https://${DOMAIN}`, DOMAIN
    );
    if (asked.status === 200) {
      const opened = await authRequest(lastLink(email));
      expect(opened.headers.get("location") ?? "").not.toContain(DOMAIN);
    }
  });
});
