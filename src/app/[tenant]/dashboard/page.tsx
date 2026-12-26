import { redirect, notFound } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  cycles,
  screeningAssignments,
  screeningScores,
} from "@/db/schema";
import {
  asksForPhoneCode,
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
  isDeadlineOpenForCycle,
} from "@/lib/session";
import { isScreenerFeedbackVisible } from "@/lib/domain/cycle";
import { hideDraftAwards } from "@/lib/domain/results";
import { PortalNav } from "@/components/PortalNav";
import { ApplicantDashboardClient } from "@/components/ApplicantDashboardClient";

export const dynamic = "force-dynamic";

export default async function TenantDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{
    submitted?: string;
    app?: string;
    receipt?: string;
    emailVerified?: string;
  }>;
}) {
  const { tenant: slug } = await params;
  const sp = await searchParams;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent(`/${slug}/dashboard`)}&tenant=${encodeURIComponent(slug)}`
    );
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
      alternateOrder: applications.alternateOrder,
      cycleYear: cycles.year,
      cyclePhase: cycles.phase,
      cycleResultsPublished: cycles.resultsPublished,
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

  // Collect anonymized screener coaching feedback ONLY for cycles past screening
  const feedbackEligibleIds = appRows
    .filter((a) => isScreenerFeedbackVisible(a.cyclePhase))
    .map((a) => a.id);

  const feedbackByAppId = new Map<string, string[]>();
  if (feedbackEligibleIds.length > 0) {
    const scoreRows = await db
      .select({
        applicationId: screeningAssignments.applicationId,
        applicantFeedback: screeningScores.applicantFeedback,
      })
      .from(screeningScores)
      .innerJoin(
        screeningAssignments,
        eq(screeningScores.assignmentId, screeningAssignments.id)
      )
      .where(
        and(
          inArray(screeningAssignments.applicationId, feedbackEligibleIds),
          eq(screeningScores.isDraft, false)
        )
      );

    for (const row of scoreRows) {
      const text = row.applicantFeedback?.trim();
      if (!text) continue;
      const list = feedbackByAppId.get(row.applicationId) ?? [];
      list.push(text);
      feedbackByAppId.set(row.applicationId, list);
    }
  }

  const activeCycleOpen = activeCycle
    ? isDeadlineOpenForCycle(activeCycle)
    : false;

  const visibleApps = appRows.map((a) =>
    hideDraftAwards(a, a.cycleResultsPublished)
  );
  const formattedApps = visibleApps.map((a) => ({
    id: a.id,
    businessName: a.businessName,
    summary: a.summary,
    college: a.college,
    status: a.status,
    alternateOrder: a.alternateOrder,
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
    screenerFeedback: feedbackByAppId.get(a.id) ?? [],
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
        userEmail={user.email}
        emailVerified={user.emailVerified}
        emailJustVerified={sp.emailVerified === "1"}
        justSubmitted={sp.submitted === "1"}
        submittedAppId={sp.app ?? null}
        receiptProblem={sp.receipt === "failed" || sp.receipt === "unknown" ? sp.receipt : null}
        requirePhoneVerification={asksForPhoneCode(tenant)}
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
