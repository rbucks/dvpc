import { describe, it, expect } from "vitest";
import { isValidTenantSlug, resolveTenantSlugFromHost } from "../tenant";

describe("tenant slug and host resolution", () => {
  it("validates allowed slugs and rejects reserved paths", () => {
    expect(isValidTenantSlug("4cd")).toBe(true);
    expect(isValidTenantSlug("sample-college")).toBe(true);
    expect(isValidTenantSlug("admin")).toBe(false);
    expect(isValidTenantSlug("api")).toBe(false);
    expect(isValidTenantSlug("platform")).toBe(false);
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
  });
});
