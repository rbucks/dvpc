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
import { currentTimeline } from "@/lib/domain/retired-text";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";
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
            <EmailVerificationBanner
              email={user.email}
              emailVerified={user.emailVerified}
              callbackURL={`/${slug}/admin`}
            />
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

  const serializeCycle = (c: (typeof allCycles)[number]) => ({
    id: c.id,
    slug: c.slug,
    year: c.year,
    title: c.title,
    isActive: c.isActive,
    phase: c.phase,
    venue: c.venue,
    finalDateLabel: c.finalDateLabel,
    finalDayShort: c.finalDayShort,
    finalDaySub: c.finalDaySub,
    finalMetaLine: c.finalMetaLine,
    pitchFormatLabel: c.pitchFormatLabel,
    opensAt: c.opensAt ? c.opensAt.toISOString() : null,
    deadlineAt: c.deadlineAt ? c.deadlineAt.toISOString() : null,
    finalistsAnnouncedAt: c.finalistsAnnouncedAt
      ? c.finalistsAnnouncedAt.toISOString()
      : null,
    finalEventAt: c.finalEventAt ? c.finalEventAt.toISOString() : null,
    maxSlides: c.maxSlides,
    maxTeamSize: c.maxTeamSize,
    maxFinalists: c.maxFinalists,
    existingBusinessCapUsd: c.existingBusinessCapUsd,
    prizes: c.prizes,
    timeline: currentTimeline(c.timeline),
    agenda: c.agenda,
    keynote: c.keynote ?? null,
    peoplesChoiceOpen: c.peoplesChoiceOpen,
    resultsPublished: c.resultsPublished,
  });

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
          theme: {
            primary: tenant.theme.primary,
            secondary: tenant.theme.secondary,
          },
        }}
        canEditDomain={roles.isSuperAdmin}
        activeCycle={serializeCycle(activeCycle)}
        allCycles={allCycles.map(serializeCycle)}
      />
    </div>
  );
}
