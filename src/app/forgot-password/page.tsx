import { resolveTenantFromContext } from "@/lib/session";
import { ForgotPasswordClient } from "@/components/ForgotPasswordClient";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const tenant = await resolveTenantFromContext({
    tenantParam: sp.tenant,
    nextUrl: sp.next,
  });

  return (
    <ForgotPasswordClient
      nextUrl={sp.next}
      tenantSlug={tenant?.slug ?? null}
      tenantName={tenant?.name ?? "Pitch Competition Portal"}
      logoUrl={tenant?.theme.logoLightUrl ?? null}
      theme={tenant?.theme ?? null}
    />
  );
}
