import { redirect, notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { AdminConsoleClient } from "@/components/AdminConsoleClient";

export const dynamic = "force-dynamic";

export default async function AdminPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/admin`)}`);
  }

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, activeCycle?.id);

  if (!roles.isAdmin) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
        <PortalNav
          tenantSlug={tenant.slug}
          tenantName={tenant.shortName}
          logoUrl={tenant.theme.logoLightUrl}
          cycleYear={activeCycle?.year}
          cyclePhase={activeCycle?.phase}
          user={user}
          roles={roles}
        />
        <main style={{ maxWidth: 640, margin: "60px auto", padding: "0 24px" }}>
          <div className="portal-card">
            <h1 className="font-display" style={{ fontSize: 36, color: "var(--navy)", margin: "0 0 8px" }}>
              Admin Access Required
            </h1>
            <p style={{ color: "var(--ink-2)" }}>
              Your account ({user.email}) does not have organizer permissions for{" "}
              {tenant.name}.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const allCycles = await db
    .select()
    .from(cycles)
    .where(eq(cycles.tenantId, tenant.id))
    .orderBy(desc(cycles.year));

  if (!activeCycle) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
        <PortalNav
          tenantSlug={tenant.slug}
          tenantName={tenant.shortName}
          logoUrl={tenant.theme.logoLightUrl}
          user={user}
          roles={roles}
        />
        <main style={{ maxWidth: 640, margin: "60px auto", padding: "0 24px" }}>
          <div className="portal-card">No cycle configured yet for this tenant.</div>
        </main>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug={tenant.slug}
        tenantName={tenant.shortName}
        logoUrl={tenant.theme.logoLightUrl}
        cycleYear={activeCycle.year}
        cyclePhase={activeCycle.phase}
        user={user}
        roles={roles}
      />
      <AdminConsoleClient
        tenant={{
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          shortName: tenant.shortName,
          customDomain: tenant.customDomain,
          requirePhoneVerification: tenant.requirePhoneVerification,
          theme: {
            primary: tenant.theme.primary,
            secondary: tenant.theme.secondary,
          },
        }}
        activeCycle={{
          id: activeCycle.id,
          slug: activeCycle.slug,
          year: activeCycle.year,
          title: activeCycle.title,
          phase: activeCycle.phase,
          venue: activeCycle.venue,
          finalDateLabel: activeCycle.finalDateLabel,
          maxSlides: activeCycle.maxSlides,
          maxFinalists: activeCycle.maxFinalists,
          peoplesChoiceOpen: activeCycle.peoplesChoiceOpen,
          resultsPublished: activeCycle.resultsPublished,
        }}
        allCycles={allCycles.map((c) => ({
          id: c.id,
          slug: c.slug,
          year: c.year,
          title: c.title,
          phase: c.phase,
          venue: c.venue,
          finalDateLabel: c.finalDateLabel,
          maxSlides: c.maxSlides,
          maxFinalists: c.maxFinalists,
          peoplesChoiceOpen: c.peoplesChoiceOpen,
          resultsPublished: c.resultsPublished,
        }))}
      />
    </div>
  );
}
