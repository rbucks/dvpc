import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycleRoles, cycles, tenants } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { AccountClient } from "@/components/AccountClient";

export const dynamic = "force-dynamic";

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ emailVerified?: string }>;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?next=/account");
  }

  const appRows = await db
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
    .orderBy(desc(applications.updatedAt));

  const roleRows = await db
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
    .where(eq(cycleRoles.userId, user.id));

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug="4cd"
        tenantName="The 4CD Pitch Competition"
        logoUrl="/assets/dvc-logo-simple.svg"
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
