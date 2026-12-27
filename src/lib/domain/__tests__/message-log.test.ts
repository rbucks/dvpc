import { describe, expect, it } from "vitest";
import { redactLinks, REMOVED_LINK } from "../message-log";

describe("redactLinks", () => {
  it("keeps plain dashboard links only", () => {
    const url = "https://www.4cdpitch.com/4cd/dashboard";
    expect(redactLinks(`Go to ${url}\nnow`)).toBe(`Go to ${url}\nnow`);
    expect(redactLinks(`${url}?token=abc`)).toBe(REMOVED_LINK);
    expect(redactLinks("https://www.4cdpitch.com/reset-password")).toBe(REMOVED_LINK);
  });

  it("removes token links with no scheme, encoded, or in brackets", () => {
    for (const s of [
      "www.4cdpitch.com/invite/SECRET",
      "(/api/auth/reset-password/SECRET)",
      "callback%3Ftoken%3DSECRET",
      '"https:\\/\\/www.4cdpitch.com\\/invite\\/SECRET"',
    ]) {
      expect(redactLinks(`before ${s} after`)).not.toContain("SECRET");
    }
  });
});
