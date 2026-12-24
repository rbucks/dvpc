import { redirect, notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
  isDeadlineOpenForCycle,
} from "@/lib/session";
import { PortalNav } from "@/components/PortalNav";
import { ApplicantDashboardClient } from "@/components/ApplicantDashboardClient";

export const dynamic = "force-dynamic";

export default async function TenantDashboardPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/dashboard`)}`);
  }

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, activeCycle?.id);

  const appRows = await db
    .select({
      id: applications.id,
      businessName: applications.businessName,
      summary: applications.summary,
      college: applications.college,
      status: applications.status,
      deadlineOverrideUntil: applications.deadlineOverrideUntil,
      cycleYear: cycles.year,
      cyclePhase: cycles.phase,
      cycleOpensAt: cycles.opensAt,
      cycleDeadlineAt: cycles.deadlineAt,
      cycleMaxSlides: cycles.maxSlides,
      initialDeckUrl: applications.initialDeckUrl,
      initialDeckSlideCount: applications.initialDeckSlideCount,
      finalDeckUrl: applications.finalDeckUrl,
      finalDeckSlideCount: applications.finalDeckSlideCount,
      youtubeVideoUrl: applications.youtubeVideoUrl,
      finalistConfirmed: applications.finalistConfirmed,
      pitchOrder: applications.pitchOrder,
      awardRank: applications.awardRank,
      isPeoplesChoiceWinner: applications.isPeoplesChoiceWinner,
    })
    .from(applications)
    .innerJoin(cycles, eq(applications.cycleId, cycles.id))
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.leadUserId, user.id)
      )
    )
    .orderBy(desc(applications.updatedAt));

  const activeCycleOpen = activeCycle
    ? isDeadlineOpenForCycle(activeCycle)
    : false;

  const formattedApps = appRows.map((a) => ({
    id: a.id,
    businessName: a.businessName,
    summary: a.summary,
    college: a.college,
    status: a.status,
    cycleYear: a.cycleYear,
    cyclePhase: a.cyclePhase,
    cycleMaxSlides: a.cycleMaxSlides,
    canEdit:
      (a.status === "draft" || a.status === "submitted") &&
      isDeadlineOpenForCycle(
        {
          phase: a.cyclePhase,
          opensAt: a.cycleOpensAt,
          deadlineAt: a.cycleDeadlineAt,
        } as Parameters<typeof isDeadlineOpenForCycle>[0],
        a.deadlineOverrideUntil
      ),
    initialDeckUrl: a.initialDeckUrl,
    initialDeckSlideCount: a.initialDeckSlideCount,
    finalDeckUrl: a.finalDeckUrl,
    finalDeckSlideCount: a.finalDeckSlideCount,
    youtubeVideoUrl: a.youtubeVideoUrl,
    finalistConfirmed: a.finalistConfirmed,
    pitchOrder: a.pitchOrder,
    awardRank: a.awardRank,
    isPeoplesChoiceWinner: a.isPeoplesChoiceWinner,
  }));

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
      <ApplicantDashboardClient
        tenantId={tenant.id}
        tenantSlug={tenant.slug}
        tenantName={tenant.name}
        requirePhoneVerification={tenant.requirePhoneVerification}
        initialPhoneVerified={user.phoneNumberVerified}
        initialPhoneNumber={user.phoneNumber}
        activeCycle={
          activeCycle
            ? {
                id: activeCycle.id,
                year: activeCycle.year,
                phase: activeCycle.phase,
                maxSlides: activeCycle.maxSlides,
                isOpen: activeCycleOpen,
              }
            : null
        }
        applications={formattedApps}
      />
    </div>
  );
}
