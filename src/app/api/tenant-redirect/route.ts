import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { tenants } from "@/db/schema";
import {
  resolveTenantSlugFromHost,
  SHORTHAND_PORTAL_PATHS,
} from "@/lib/domain/tenant";

export const runtime = "nodejs";

/**
 * Node-runtime host-aware redirect resolver for shorthand portal paths
 * (`/apply`, `/dashboard`, `/screen`, `/judge`, `/vote`, `/admin`).
 * Rewritten from Edge middleware so custom domains registered in Postgres
 * redirect to `/<resolved-tenant>/<path>` without hardcoding a single tenant.
 */
export async function GET(req: NextRequest) {
  const to = req.nextUrl.searchParams.get("to") || "/dashboard";
  const qs = req.nextUrl.searchParams.get("qs") || "";

  if (!SHORTHAND_PORTAL_PATHS.has(to)) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const defaultSlug = (process.env.DEFAULT_TENANT_SLUG || "4cd").toLowerCase();

  const allTenants = await db
    .select({ slug: tenants.slug, customDomain: tenants.customDomain })
    .from(tenants);

  const resolvedSlug =
    resolveTenantSlugFromHost(host, allTenants, defaultSlug) || defaultSlug;

  const destination = new URL(`/${resolvedSlug}${to}`, req.url);
  if (qs.startsWith("?")) {
    destination.search = qs;
  }

  return NextResponse.redirect(destination);
}
