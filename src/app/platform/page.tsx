import { redirect } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, tenants } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";
import { countOtherAccounts, listSchoolEntries } from "@/lib/schools";
import { PortalNav } from "@/components/PortalNav";
import { PlatformAdminClient } from "@/components/PlatformAdminClient";

export const dynamic = "force-dynamic";

export default async function PlatformPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/platform");
  if (!user.isSuperAdmin) redirect("/account");

  const rows = await db
    .select()
    .from(tenants)
    .orderBy(desc(tenants.createdAt));

  const summaries = await Promise.all(
    rows.map(async (t) => {
      const [appCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(applications)
        .where(eq(applications.tenantId, t.id));
      const [cycleCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(cycles)
        .where(eq(cycles.tenantId, t.id));
      return {
        id: t.id,
        slug: t.slug,
        name: t.name,
        shortName: t.shortName,
        customDomain: t.customDomain,
        primaryColor: t.theme.primary,
        applicationCount: appCount?.count ?? 0,
        cycleCount: cycleCount?.count ?? 0,
      };
    })
  );

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug="4cd"
        tenantName="Platform Console"
        logoUrl="/assets/dvc-logo-simple.svg"
        user={{
          name: user.name,
          email: user.email,
          isSuperAdmin: user.isSuperAdmin,
        }}
        roles={{ isAdmin: true, isScreener: false, isJudge: false, isSuperAdmin: true }}
      />
      <PlatformAdminClient
        initialTenants={summaries}
        initialSchools={await listSchoolEntries()}
        initialOtherAccounts={await countOtherAccounts()}
      />
    </div>
  );
}
