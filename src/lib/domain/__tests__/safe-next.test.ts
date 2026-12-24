import { describe, expect, it } from "vitest";
import { safeNextPath } from "../safe-next";

const FALLBACK = "/account";

describe("safeNextPath", () => {
  it.each([
    "/", "/4cd/dashboard", "/4cd/dashboard?emailVerified=1", "/invite/abc_DEF-123", "/4cd/apply/app_1#deck",
    "/account?tenant=4cd", "/4cd/vote?name=J%C3%B6rg%20%26%20Co",
    "/verify-phone?next=%2F4cd%2Fapply&tenant=4cd",
  ])("keeps %s", (next) => expect(safeNextPath(next, FALLBACK)).toBe(next));

  it.each([
    "//evil.example", "///evil.example", "/\\evil.example", "\\\\evil.example", "/\\/evil.example", "\\/evil.example",
    "/%5Cevil.example", "/%5cevil.example", "/%2Fevil.example", "/%2f%2fevil.example", "%2F%2Fevil.example",
    "/%255Cevil.example", "/%252Fevil.example", "/%25252Fevil.example",
    "/\t/evil.example", "/\n/evil.example", "/\r\n/evil.example", "\t//evil.example", " //evil.example", "/%09/evil.example",
    "/%0a/evil.example", "/%250a/evil.example", "/x\0y",
    "/..//evil.example", "/.//evil.example", "/4cd/..//evil.example", "/%2e%2e//evil.example", "/..\\\\evil.example",
    "https://evil.example", "http:evil.example", "HTTPS://evil.example/4cd", "https:/evil.example",
    "javascript:alert(1)", "JavaScript:alert(1)", "java\tscript:alert(1)", "/\tjavascript:alert(1)", "data:text/html,x",
    "evil.example", "@evil.example", "/%", "/%E0%A4%A", "", " ", undefined, null, 7, ["/4cd", "//evil.example"], {},
  ])("refuses %j", (next) => expect(safeNextPath(next, FALLBACK)).toBe(FALLBACK));

  it("never returns anything that a browser would open on another site", () => {
    const parts = ["/", "\\", "%2F", "%5C", "%252F", "\t", "\n", ".", "..", "@", ":", "https:", "evil.example", "?", "#", "%09", ";"];
    let kept = 0;
    for (const a of parts) for (const b of parts) for (const c of parts) for (const d of parts) {
      const got = safeNextPath(a + b + c + d, FALLBACK);
      const opened = new URL(got, "https://www.4cdpitch.com/login");
      expect(opened.origin, JSON.stringify(a + b + c + d)).toBe("https://www.4cdpitch.com");
      if (got !== FALLBACK) kept += 1;
    }
    expect(kept).toBeGreaterThan(100);
  });
});
