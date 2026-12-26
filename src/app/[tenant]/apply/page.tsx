import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import {
  asksForPhoneCode,
  getActiveCycleForTenant,
  getCurrentUser,
  getCycleApplicationWindowStatus,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";

export const dynamic = "force-dynamic";

function formatPtDate(date: Date | null | undefined): string | null {
  if (!date) return null;
  return `${new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  }).format(date)} PT`;
}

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
    redirect(
      `/login?next=${encodeURIComponent(`/${slug}/apply`)}&tenant=${encodeURIComponent(slug)}`
    );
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
          <div className="portal-card">
            <div className="mono-tag" style={{ marginBottom: 8 }}>
              {tenant.name}
            </div>
            <h1
              className="font-display"
              style={{ fontSize: 38, lineHeight: 1, color: "var(--navy)", margin: "0 0 12px" }}
            >
              Applications Not Open Yet
            </h1>
            <p style={{ color: "var(--ink-2)", margin: "0 0 20px" }}>
              No active competition cycle is open yet. Check back soon or return to the homepage for schedule announcements.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href={`/${tenant.slug}/dashboard`} className="cta-btn sm">
                Go to Dashboard →
              </Link>
              <Link href={`/${tenant.slug}`} className="cta-btn ghost sm">
                Competition Homepage
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const windowStatus = getCycleApplicationWindowStatus(cycle);
  const opensLabel = formatPtDate(cycle.opensAt);
  const deadlineLabel = formatPtDate(cycle.deadlineAt) ?? "See schedule";

  if (!windowStatus.isOpen) {
    const headline =
      windowStatus.reason === "not_yet_open"
        ? `${cycle.year} Applications Open Soon`
        : windowStatus.reason === "deadline_passed"
        ? `${cycle.year} Applications Are Closed`
        : `Applications Are Closed (${cycle.phase.replace("_", " ")})`;

    const explanation =
      windowStatus.reason === "not_yet_open"
        ? `Applications for the ${cycle.year} ${tenant.name} have not opened yet.`
        : windowStatus.reason === "deadline_passed"
        ? `The application deadline for the ${cycle.year} ${tenant.name} has passed.`
        : `The ${cycle.year} ${tenant.name} is currently in the ${cycle.phase.replace("_", " ")} phase and is no longer accepting new entries.`;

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
        <main style={{ maxWidth: 680, margin: "56px auto", padding: "0 24px" }}>
          <div className="portal-card" style={{ display: "grid", gap: 16 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span className="portal-badge amber">Applications Closed</span>
              <span className="portal-badge">
                {cycle.year} · {cycle.phase.replace("_", " ")}
              </span>
            </div>
            <h1
              className="font-display"
              style={{ fontSize: 42, lineHeight: 0.96, color: "var(--navy)", margin: 0 }}
            >
              {headline}
            </h1>
            <p style={{ margin: 0, color: "var(--ink-2)", fontSize: 16 }}>
              {explanation}
            </p>
            <div
              className="portal-card-bone"
              style={{ padding: 16, display: "grid", gap: 6, fontSize: 14 }}
            >
              {opensLabel && (
                <div>
                  <strong style={{ color: "var(--navy)" }}>Opens:</strong> {opensLabel}
                </div>
              )}
              <div>
                <strong style={{ color: "var(--navy)" }}>Deadline:</strong> {deadlineLabel}
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
              <Link href={`/${tenant.slug}/dashboard`} className="cta-btn">
                View Applicant Dashboard →
              </Link>
              <Link href={`/${tenant.slug}`} className="cta-btn ghost">
                Competition Homepage
              </Link>
            </div>
          </div>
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
        requirePhoneVerification={asksForPhoneCode(tenant)}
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
