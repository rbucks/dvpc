import { describe, it, expect } from "vitest";
import {
  buildGenericTenantMarketingContent,
  extractTenantSlugFromNextUrl,
  isValidTenantSlug,
  matchTenantSlugByCustomDomain,
  parseTenantHostMap,
  resolveShorthandRedirect,
  resolveTenantSlugFromHost,
} from "../tenant";

describe("tenant slug and host resolution", () => {
  it("validates allowed slugs and rejects reserved paths", () => {
    expect(isValidTenantSlug("4cd")).toBe(true);
    expect(isValidTenantSlug("sample-college")).toBe(true);
    expect(isValidTenantSlug("admin")).toBe(false);
    expect(isValidTenantSlug("api")).toBe(false);
    expect(isValidTenantSlug("platform")).toBe(false);
    expect(isValidTenantSlug("forgot-password")).toBe(false);
    expect(isValidTenantSlug("Bad Slug!")).toBe(false);
  });

  it("resolves custom domains, www variants, and localhost defaults", () => {
    const tenants = [
      { slug: "4cd", customDomain: "www.4cdpitch.com" },
      { slug: "laney", customDomain: "pitch.laney.edu" },
    ];
    expect(resolveTenantSlugFromHost("www.4cdpitch.com", tenants, "4cd")).toBe("4cd");
    expect(resolveTenantSlugFromHost("4cdpitch.com", tenants, "4cd")).toBe("4cd");
    expect(resolveTenantSlugFromHost("pitch.laney.edu", tenants, "4cd")).toBe("laney");
    expect(resolveTenantSlugFromHost("localhost:3000", tenants, "4cd")).toBe("4cd");
    expect(matchTenantSlugByCustomDomain("localhost:3000", tenants)).toBeNull();
    expect(matchTenantSlugByCustomDomain("pitch.laney.edu", tenants)).toBe("laney");
  });

  it("handles host-aware shorthand redirects without hardcoding 4cd", () => {
    const hostMap = parseTenantHostMap(
      "pitch.laney.edu=laney,www.4cdpitch.com=4cd"
    );

    expect(
      resolveShorthandRedirect({
        pathname: "/apply",
        host: "pitch.laney.edu",
        hostMap,
      })
    ).toEqual({ action: "redirect", pathname: "/laney/apply" });

    expect(
      resolveShorthandRedirect({
        pathname: "/vote",
        host: "4cdpitch.com",
        hostMap,
      })
    ).toEqual({ action: "redirect", pathname: "/4cd/vote" });

    // Dynamic custom domains not in static env map rewrite to Node resolver
    expect(
      resolveShorthandRedirect({
        pathname: "/dashboard",
        host: "pitch.new-school.edu",
        hostMap,
      })
    ).toEqual({ action: "rewrite_resolver", targetPath: "/dashboard" });

    // Non-shorthand paths pass straight through
    expect(
      resolveShorthandRedirect({
        pathname: "/sample-college/apply",
        host: "localhost:3000",
        hostMap,
      })
    ).toEqual({ action: "next" });
  });

  it("extracts tenant slug from next URL paths and query params", () => {
    expect(extractTenantSlugFromNextUrl("/sample-college/apply")).toBe(
      "sample-college"
    );
    expect(
      extractTenantSlugFromNextUrl("/verify-phone?next=/4cd/apply&tenant=sample-college")
    ).toBe("sample-college");
    expect(extractTenantSlugFromNextUrl("/account")).toBeNull();
    expect(extractTenantSlugFromNextUrl("//evil.example/4cd/apply")).toBeNull();
  });

  it("builds generic tenant marketing content without 4CD flyers or links", () => {
    const content = buildGenericTenantMarketingContent({
      name: "Laney College Pitch",
      shortName: "Laney Pitch",
      contactEmail: "pitch@laney.edu",
    });

    expect(content.faqs.some((f) => f.flyerLinks)).toBe(false);
    expect(content.faqs.some((f) => f.question.includes("4CD"))).toBe(false);
    expect(content.resources.some((r) => r.title.includes("2026"))).toBe(false);
    expect(content.contactEmail).toBe("pitch@laney.edu");
    expect(content.discordUrl).toBe("mailto:pitch@laney.edu");
  });
});
