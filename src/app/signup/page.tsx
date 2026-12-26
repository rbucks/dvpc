import { safeNextPath } from "@/lib/domain/safe-next";
import { listSchools } from "@/lib/schools";
import { resolveTenantFromContext } from "@/lib/session";
import { SignupClient } from "@/components/SignupClient";

export const dynamic = "force-dynamic";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const tenant = await resolveTenantFromContext({
    tenantParam: sp.tenant,
    nextUrl: sp.next,
  });

  const safeNext = safeNextPath(
    sp.next,
    tenant ? `/${tenant.slug}/apply` : "/account"
  );

  return (
    <SignupClient
      nextUrl={safeNext}
      tenantSlug={tenant?.slug ?? null}
      tenantName={tenant?.name ?? "Pitch Competition Portal"}
      logoUrl={tenant?.theme.logoLightUrl ?? null}
      theme={tenant?.theme ?? null}
      schools={await listSchools()}
    />
  );
}
