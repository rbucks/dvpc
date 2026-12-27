import { db } from "@/db";
import { tenants } from "@/db/schema";
import { matchTenantSlugByCustomDomain } from "@/lib/domain/tenant";

const PLATFORM_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://www.4cdpitch.com",
  "https://4cdpitch.com",
  ...(process.env.NEXT_PUBLIC_APP_URL ? [process.env.NEXT_PUBLIC_APP_URL] : []),
];

// better-auth treats * and ? in an origin as wildcards, so allow plain hosts only.
const PLAIN_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/;

/**
 * Origins allowed to call the auth API: the platform's own, plus the school domain
 * this request arrived on. A school's domain is trusted only for requests made to
 * that same domain. School admins can edit it, so trusting every configured domain
 * everywhere would let one of them receive another site's sign-in and reset tokens.
 */
export async function trustedOriginsFor(request?: Request): Promise<string[]> {
  const host = (
    request?.headers.get("x-forwarded-host") || request?.headers.get("host")
  )
    ?.trim()
    .toLowerCase();
  if (!host || !PLAIN_HOST.test(host)) return PLATFORM_ORIGINS;
  if (PLATFORM_ORIGINS.some((o) => o.endsWith(`://${host}`))) return PLATFORM_ORIGINS;

  try {
    const rows = await db
      .select({ slug: tenants.slug, customDomain: tenants.customDomain })
      .from(tenants);
    if (!matchTenantSlugByCustomDomain(host, rows)) return PLATFORM_ORIGINS;
  } catch {
    return PLATFORM_ORIGINS;
  }
  return [
    ...PLATFORM_ORIGINS,
    `https://${host}`,
    ...(process.env.NODE_ENV === "production" ? [] : [`http://${host}`]),
  ];
}
