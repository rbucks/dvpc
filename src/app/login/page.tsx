import { resolveTenantFromContext } from "@/lib/session";
import { LoginClient } from "@/components/LoginClient";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const tenant = await resolveTenantFromContext({
    tenantParam: sp.tenant,
    nextUrl: sp.next,
  });

  const safeNext =
    sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//")
      ? sp.next
      : tenant
      ? `/${tenant.slug}/dashboard`
      : "/account";

  return (
    <LoginClient
      nextUrl={safeNext}
      tenantSlug={tenant?.slug ?? null}
      tenantName={tenant?.name ?? "Pitch Competition Portal"}
      logoUrl={tenant?.theme.logoLightUrl ?? null}
      theme={tenant?.theme ?? null}
    />
  );
}
