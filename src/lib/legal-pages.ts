import { headers } from "next/headers";
import { PRIVACY } from "@/content/privacy";
import { TERMS } from "@/content/terms";
import { db } from "@/db";
import { tenants } from "@/db/schema";
import { openMarks } from "@/lib/domain/legal-text";
import { parseTenantHostMap, resolveTenantSlugFromHost } from "@/lib/domain/tenant";
import { isLocal } from "@/lib/local";

/** /privacy and /terms are written for this school only. */
export const LEGAL_TENANT = "4cd";

/**
 * Whether /privacy and /terms open on the address of this request. It follows from the
 * texts: one open question in either keeps both closed, because they link to each other.
 */
export async function legalPagesOpen(): Promise<boolean> {
  if (openMarks(PRIVACY).length > 0 || openMarks(TERMS).length > 0) return false;

  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host");
  const name = host?.split(":")[0].toLowerCase().trim() ?? "";
  const map = parseTenantHostMap(process.env.TENANT_HOST_MAP);
  // As in the middleware, an address in the list counts with and without "www.".
  const mapped = map[name] ?? map[name.replace(/^www\./, "")];
  if (mapped && mapped !== LEGAL_TENANT) return false;
  const all = await db
    .select({ slug: tenants.slug, customDomain: tenants.customDomain })
    .from(tenants);
  const fallback = (process.env.DEFAULT_TENANT_SLUG || LEGAL_TENANT).toLowerCase();
  return resolveTenantSlugFromHost(host, all, fallback) === LEGAL_TENANT;
}

type Search = Promise<{ draft?: string }>;

/**
 * "open" for everyone, "draft" with the open questions showing, or null for "not found".
 * A draft shows only on a developer's own computer, and only when asked for with ?draft=1.
 */
export async function legalPageMode(search: Search): Promise<"open" | "draft" | null> {
  if (isLocal() && (await search).draft === "1") return "draft";
  return (await legalPagesOpen()) ? "open" : null;
}
