import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycleRoles, cycles, tenants } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  resolveTenantFromContext,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { AccountClient } from "@/components/AccountClient";
import { themeToCssVars } from "@/components/TenantThemeStyle";

export const dynamic = "force-dynamic";

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ emailVerified?: string; tenant?: string }>;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    const loginNext = sp.tenant
      ? `/account?tenant=${encodeURIComponent(sp.tenant)}`
      : "/account";
    redirect(
      sp.tenant
        ? `/login?next=${encodeURIComponent(loginNext)}&tenant=${encodeURIComponent(sp.tenant)}`
        : `/login?next=${encodeURIComponent(loginNext)}`
    );
  }

  const [appRows, roleRows, contextTenant] = await Promise.all([
    db
      .select({
        id: applications.id,
        businessName: applications.businessName,
        status: applications.status,
        tenantSlug: tenants.slug,
        tenantName: tenants.shortName,
        cycleYear: cycles.year,
      })
      .from(applications)
      .innerJoin(tenants, eq(applications.tenantId, tenants.id))
      .innerJoin(cycles, eq(applications.cycleId, cycles.id))
      .where(eq(applications.leadUserId, user.id))
      .orderBy(desc(applications.updatedAt)),
    db
      .select({
        id: cycleRoles.id,
        role: cycleRoles.role,
        tenantSlug: tenants.slug,
        tenantName: tenants.shortName,
        cycleYear: cycles.year,
      })
      .from(cycleRoles)
      .innerJoin(tenants, eq(cycleRoles.tenantId, tenants.id))
      .innerJoin(cycles, eq(cycleRoles.cycleId, cycles.id))
      .where(
        and(eq(cycleRoles.userId, user.id), eq(cycleRoles.isActive, true))
      ),
    resolveTenantFromContext({ tenantParam: sp.tenant }),
  ]);

  // If no explicit tenant/custom domain context, infer from the user's most recent app/role
  const inferredSlug =
    contextTenant?.slug ??
    appRows[0]?.tenantSlug ??
    roleRows[0]?.tenantSlug ??
    null;
  const resolvedTenant =
    contextTenant ?? (inferredSlug ? await getTenantBySlug(inferredSlug) : null);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--paper)",
        ...(resolvedTenant ? themeToCssVars(resolvedTenant.theme) : {}),
      }}
    >
      <PortalNav
        tenantSlug={resolvedTenant?.slug ?? null}
        tenantName={resolvedTenant?.name ?? "Pitch Competition Portal"}
        logoUrl={resolvedTenant?.theme.logoLightUrl ?? null}
        user={{
          name: user.name,
          email: user.email,
          phoneNumberVerified: user.phoneNumberVerified,
          isSuperAdmin: user.isSuperAdmin,
        }}
        roles={{
          isSuperAdmin: user.isSuperAdmin,
          isAdmin: roleRows.some((r) => r.role === "admin"),
          isScreener: roleRows.some((r) => r.role === "screener"),
          isJudge: roleRows.some((r) => r.role === "judge"),
        }}
      />
      <AccountClient
        tenantId={resolvedTenant?.id ?? null}
        tenantSlug={resolvedTenant?.slug ?? null}
        tenantName={resolvedTenant?.shortName ?? null}
        colleges={resolvedTenant ? resolvedTenant.colleges.map((c) => c.name) : []}
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerified,
          phoneNumber: user.phoneNumber,
          phoneNumberVerified: user.phoneNumberVerified,
          city: user.city,
          defaultCollege: user.defaultCollege,
          enrollmentType: user.enrollmentType,
          isSuperAdmin: user.isSuperAdmin,
        }}
        emailJustVerified={sp.emailVerified === "1"}
        applications={appRows}
        roles={roleRows}
      />
    </div>
  );
}
