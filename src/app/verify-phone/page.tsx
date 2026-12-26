import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/domain/safe-next";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import { getCurrentUser, resolveTenantFromContext } from "@/lib/session";
import { VerifyPhoneClient } from "@/components/VerifyPhoneClient";

export const dynamic = "force-dynamic";

export default async function VerifyPhonePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const tenantParam = sp.tenant?.trim() || "";
  const tenant = await resolveTenantFromContext({
    tenantParam,
    nextUrl: sp.next,
  });

  const safeNext = safeNextPath(
    sp.next,
    tenant ? `/${tenant.slug}/apply` : "/account"
  );

  if (!PHONE_CODES_ON) redirect(safeNext);

  const user = await getCurrentUser();
  if (!user) {
    const verifyParams = new URLSearchParams();
    verifyParams.set("next", safeNext);
    const effectiveTenant = tenantParam || tenant?.slug || "";
    if (effectiveTenant) {
      verifyParams.set("tenant", effectiveTenant);
    }
    const loginParams = new URLSearchParams();
    loginParams.set("next", `/verify-phone?${verifyParams.toString()}`);
    if (effectiveTenant) {
      loginParams.set("tenant", effectiveTenant);
    }
    redirect(`/login?${loginParams.toString()}`);
  }

  return (
    <VerifyPhoneClient
      nextUrl={safeNext}
      tenantId={tenant?.id}
      tenantSlug={tenant?.slug ?? null}
      tenantName={tenant?.name ?? "Pitch Competition Portal"}
      logoUrl={tenant?.theme.logoLightUrl ?? null}
      theme={tenant?.theme ?? null}
      initialPhone={user.phoneNumber}
    />
  );
}
