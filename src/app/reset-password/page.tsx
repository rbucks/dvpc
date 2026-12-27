import { resolveTenantFromContext } from "@/lib/session";
import { ResetPasswordClient } from "@/components/ResetPasswordClient";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const tenant = await resolveTenantFromContext({
    tenantParam: sp.tenant,
  });

  return (
    <ResetPasswordClient
      token={sp.token || ""}
      urlError={sp.error || ""}
      tenantSlug={tenant?.slug ?? null}
      tenantName={tenant?.name ?? "Pitch Competition Portal"}
      logoUrl={tenant?.theme.logoLightUrl ?? null}
      theme={tenant?.theme ?? null}
    />
  );
}
