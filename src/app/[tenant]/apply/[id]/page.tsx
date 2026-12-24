import { redirect, notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";

export const dynamic = "force-dynamic";

export default async function EditApplicationPage({
  params,
}: {
  params: Promise<{ tenant: string; id: string }>;
}) {
  const { tenant: slug, id } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/apply/${id}`)}`);
  }

  const [app] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!app || app.leadUserId !== user.id) notFound();

  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .limit(1);
  if (!cycle) notFound();

  const members = await db
    .select()
    .from(applicationMembers)
    .where(eq(applicationMembers.applicationId, app.id));

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);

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
        initialApp={{
          id: app.id,
          businessName: app.businessName,
          summary: app.summary,
          ideaDescription: app.ideaDescription,
          rationale: app.rationale,
          college: app.college,
          enrollmentType: app.enrollmentType as
            | "credit"
            | "dual_enrollment"
            | "non_credit",
          courseEnrolledConfirmed: app.courseEnrolledConfirmed,
          isExistingBusiness: app.isExistingBusiness,
          underRevenueCapConfirmed: app.underRevenueCapConfirmed,
          isRepeatEntrant: app.isRepeatEntrant,
          newConceptConfirmed: app.newConceptConfirmed,
          ipAgreementConfirmed: app.ipAgreementConfirmed,
          initialDeckUrl: app.initialDeckUrl,
          initialDeckFilename: app.initialDeckFilename,
          initialDeckSlideCount: app.initialDeckSlideCount,
          externalDeckUrl: app.externalDeckUrl,
          status: app.status,
          members: members.map((m) => ({
            fullName: m.fullName,
            email: m.email,
            college: m.college,
            isLead: m.isLead,
          })),
        }}
      />
    </div>
  );
}
