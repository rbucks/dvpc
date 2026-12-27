import { redirect, notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  applicationMembers,
  screeningAssignments,
  screeningScores,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { recusedEntries, withoutDecks } from "@/lib/recusals";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";
import { PortalNav } from "@/components/PortalNav";
import { ScreenerWorkspaceClient } from "@/components/ScreenerWorkspaceClient";

export const dynamic = "force-dynamic";

export default async function ScreenerPage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/screen`)}`);
  }

  const cycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, cycle?.id);

  if (!roles.isScreener && !roles.isAdmin) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
        <PortalNav
          tenantSlug={tenant.slug}
          tenantName={tenant.shortName}
          logoUrl={tenant.theme.logoLightUrl}
          cycleYear={cycle?.year}
          cyclePhase={cycle?.phase}
          user={user}
          roles={roles}
        />
        <main style={{ maxWidth: 640, margin: "60px auto", padding: "0 24px" }}>
          <div className="portal-card">
            <h1 className="font-display" style={{ fontSize: 36, color: "var(--navy)", margin: "0 0 8px" }}>
              Screener Access Required
            </h1>
            <p style={{ color: "var(--ink-2)" }}>
              Your account ({user.email}) is not listed as a screener for the{" "}
              {cycle?.year ?? ""} cycle. Contact the organizer if you expected an invite.
            </p>
            <EmailVerificationBanner
              email={user.email}
              emailVerified={user.emailVerified}
              callbackURL={`/${slug}/screen`}
            />
          </div>
        </main>
      </div>
    );
  }

  const rows = cycle
    ? await db
        .select({
          assignment: screeningAssignments,
          application: {
            id: applications.id,
            businessName: applications.businessName,
            summary: applications.summary,
            ideaDescription: applications.ideaDescription,
            rationale: applications.rationale,
            college: applications.college,
            enrollmentType: applications.enrollmentType,
            initialDeckUrl: applications.initialDeckUrl,
            initialDeckSlideCount: applications.initialDeckSlideCount,
            externalDeckUrl: applications.externalDeckUrl,
          },
          myScore: screeningScores,
        })
        .from(screeningAssignments)
        .innerJoin(
          applications,
          eq(screeningAssignments.applicationId, applications.id)
        )
        .leftJoin(
          screeningScores,
          eq(screeningScores.assignmentId, screeningAssignments.id)
        )
        .where(
          and(
            eq(screeningAssignments.tenantId, tenant.id),
            eq(screeningAssignments.cycleId, cycle.id),
            eq(screeningAssignments.screenerUserId, user.id)
          )
        )
    : [];

  const recused = cycle ? await recusedEntries(user.id, cycle.id) : new Set<string>();
  const enriched = await Promise.all(
    rows.map(async (r) => {
      const members = await db
        .select({
          fullName: applicationMembers.fullName,
          college: applicationMembers.college,
          isLead: applicationMembers.isLead,
        })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, r.application.id));

      return {
        assignmentId: r.assignment.id,
        status: r.assignment.status,
        recusalReason: r.assignment.recusalReason,
        application: {
          ...(recused.has(r.application.id) ? withoutDecks(r.application) : r.application),
          members,
        },
        myScore: r.myScore
          ? {
              scores: r.myScore.scores,
              totalScore: r.myScore.totalScore,
              notes: r.myScore.notes,
              applicantFeedback: r.myScore.applicantFeedback,
              isDraft: r.myScore.isDraft,
            }
          : null,
      };
    })
  );

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug={tenant.slug}
        tenantName={tenant.shortName}
        logoUrl={tenant.theme.logoLightUrl}
        cycleYear={cycle?.year}
        cyclePhase={cycle?.phase}
        user={user}
        roles={roles}
      />
      <ScreenerWorkspaceClient
        tenantSlug={tenant.slug}
        rubric={cycle?.screeningRubric ?? []}
        assignments={enriched}
      />
    </div>
  );
}
