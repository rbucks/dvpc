import { redirect, notFound } from "next/navigation";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";

export const dynamic = "force-dynamic";

export default async function ApplyPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/apply`)}`);
  }

  const cycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, cycle?.id);

  if (!cycle) {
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
          <div className="portal-card">No active competition cycle is open yet.</div>
        </main>
      </div>
    );
  }

  const deadlineLabel = cycle.deadlineAt
    ? `${new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Los_Angeles",
      }).format(cycle.deadlineAt)} PT`
    : "See schedule";

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug={tenant.slug}
        tenantName={tenant.shortName}
        logoUrl={tenant.theme.logoLightUrl}
        cycleYear={cycle.year}
        cyclePhase={cycle.phase}
        user={user}
        roles={roles}
      />
      <ApplicationFormClient
        tenantId={tenant.id}
        tenantSlug={tenant.slug}
        tenantName={tenant.name}
        colleges={tenant.colleges.map((c) => c.name)}
        deckTemplateUrl={tenant.marketingContent.deckTemplateUrl}
        requirePhoneVerification={tenant.requirePhoneVerification}
        initialPhoneVerified={user.phoneNumberVerified}
        initialPhoneNumber={user.phoneNumber}
        user={user}
        cycle={{
          year: cycle.year,
          phase: cycle.phase,
          maxSlides: cycle.maxSlides,
          maxTeamSize: cycle.maxTeamSize,
          existingBusinessCapUsd: cycle.existingBusinessCapUsd,
          deadlineLabel,
        }}
      />
    </div>
  );
}
