import { redirect } from "next/navigation";
import { getCurrentUser, getTenantBySlug } from "@/lib/session";
import { VerifyPhoneClient } from "@/components/VerifyPhoneClient";

export const dynamic = "force-dynamic";

const RESERVED_SEGMENTS = new Set([
  "login",
  "signup",
  "verify-phone",
  "forgot-password",
  "reset-password",
  "account",
  "platform",
  "invite",
  "api",
]);

function inferTenantSlug(
  explicitTenant?: string,
  nextUrl?: string
): string | null {
  if (explicitTenant && /^[a-z0-9-]+$/i.test(explicitTenant.trim())) {
    return explicitTenant.trim().toLowerCase();
  }
  if (nextUrl && nextUrl.startsWith("/")) {
    const firstSegment = nextUrl.split("?")[0].split("/").filter(Boolean)[0];
    if (
      firstSegment &&
      !RESERVED_SEGMENTS.has(firstSegment.toLowerCase()) &&
      /^[a-z0-9-]+$/i.test(firstSegment)
    ) {
      return firstSegment.toLowerCase();
    }
  }
  return null;
}

export default async function VerifyPhonePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const rawNext =
    sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//")
      ? sp.next
      : "/4cd/apply";
  const tenantParam = sp.tenant?.trim() || "";

  const user = await getCurrentUser();
  if (!user) {
    const verifyParams = new URLSearchParams();
    verifyParams.set("next", rawNext);
    if (tenantParam) {
      verifyParams.set("tenant", tenantParam);
    }
    const loginParams = new URLSearchParams();
    loginParams.set("next", `/verify-phone?${verifyParams.toString()}`);
    if (tenantParam) {
      loginParams.set("tenant", tenantParam);
    }
    redirect(`/login?${loginParams.toString()}`);
  }

  const resolvedSlug = inferTenantSlug(tenantParam, rawNext);
  const tenant = resolvedSlug ? await getTenantBySlug(resolvedSlug) : null;

  return (
    <VerifyPhoneClient
      nextUrl={rawNext}
      tenantId={tenant?.id}
      tenantSlug={tenant?.slug}
      tenantName={tenant?.name ?? "The 4CD Pitch Competition"}
      logoUrl={tenant?.theme.logoLightUrl ?? "/assets/dvc-logo-simple.svg"}
      initialPhone={user.phoneNumber}
    />
  );
}
