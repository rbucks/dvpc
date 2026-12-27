import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { tenants } from "@/db/schema";
import { resolveTenantSlugFromHost } from "@/lib/domain/tenant";
import { getTenantBySlug } from "@/lib/session";
import { MarketingSite } from "@/components/MarketingSite";

export const dynamic = "force-dynamic";

export default async function RootHomePage() {
  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host");
  const defaultSlug = (process.env.DEFAULT_TENANT_SLUG || "4cd").toLowerCase();

  const allTenants = await db
    .select({ slug: tenants.slug, customDomain: tenants.customDomain })
    .from(tenants);

  const resolvedSlug =
    resolveTenantSlugFromHost(host, allTenants, defaultSlug) || defaultSlug;

  const tenant = await getTenantBySlug(resolvedSlug);
  if (!tenant) {
    notFound();
  }

  return <MarketingSite tenant={tenant} />;
}
