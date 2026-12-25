import { redirect, notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, judgeRecusals, judgeScores } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { recusedEntries, withoutDecks } from "@/lib/recusals";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";
import { PortalNav } from "@/components/PortalNav";
import { JudgeScoringClient } from "@/components/JudgeScoringClient";

export const dynamic = "force-dynamic";

export default async function JudgePage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/${slug}/judge`)}`);
  }

  const cycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, cycle?.id);

  if (!roles.isJudge && !roles.isAdmin) {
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
              Judge Access Required
            </h1>
            <p style={{ color: "var(--ink-2)" }}>
              Your account ({user.email}) is not assigned to the judging panel for{" "}
              {cycle?.year ?? ""}.
            </p>
            <EmailVerificationBanner
              email={user.email}
              emailVerified={user.emailVerified}
              callbackURL={`/${slug}/judge`}
            />
          </div>
        </main>
      </div>
    );
  }

  // STRICTLY ISOLATED FROM ROUND 1: no screening results
  const finalistRows = cycle
    ? await db
        .select({
          id: applications.id,
          businessName: applications.businessName,
          summary: applications.summary,
          college: applications.college,
          pitchOrder: applications.pitchOrder,
          finalDeckUrl: applications.finalDeckUrl,
          initialDeckUrl: applications.initialDeckUrl,
          externalDeckUrl: applications.externalDeckUrl,
          youtubeVideoUrl: applications.youtubeVideoUrl,
        })
        .from(applications)
        .where(
          and(
            eq(applications.tenantId, tenant.id),
            eq(applications.cycleId, cycle.id),
            eq(applications.status, "finalist")
          )
        )
        .orderBy(asc(applications.pitchOrder), asc(applications.businessName))
    : [];

  const myScores = cycle
    ? await db
        .select()
        .from(judgeScores)
        .where(
          and(
            eq(judgeScores.tenantId, tenant.id),
            eq(judgeScores.cycleId, cycle.id),
            eq(judgeScores.judgeUserId, user.id)
          )
        )
    : [];
  const scoreMap = new Map(myScores.map((s) => [s.applicationId, s]));
  const recusals = cycle
    ? await db
        .select()
        .from(judgeRecusals)
        .where(and(eq(judgeRecusals.cycleId, cycle.id), eq(judgeRecusals.judgeUserId, user.id)))
    : [];
  const recusalMap = new Map(recusals.map((r) => [r.applicationId, r.reason]));

  // Only which teams they stepped back from, so that no screening result is read here.
  const recused = cycle ? await recusedEntries(user.id, cycle.id) : new Set<string>();
  const finalists = await Promise.all(
    finalistRows.map(async (f, i) => {
      const members = await db
        .select({
          fullName: applicationMembers.fullName,
          college: applicationMembers.college,
          isLead: applicationMembers.isLead,
        })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, f.id));
      const decks = recused.has(f.id) ? withoutDecks(f) : f;
      const ms = scoreMap.get(f.id);
      return {
        id: f.id,
        businessName: f.businessName,
        summary: f.summary,
        college: f.college,
        pitchOrder: f.pitchOrder ?? i + 1,
        deckUrl: decks.finalDeckUrl || decks.initialDeckUrl || null,
        externalDeckUrl: decks.externalDeckUrl,
        deckHidden: recused.has(f.id),
        youtubeVideoUrl: f.youtubeVideoUrl,
        members,
        recusalReason: recusalMap.get(f.id) ?? null,
        myScore: ms
          ? {
              scores: ms.scores,
              totalScore: ms.totalScore,
              notes: ms.notes,
              isDraft: ms.isDraft,
              draft: ms.draft,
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
      <JudgeScoringClient
        tenantSlug={tenant.slug}
        pitchFormatLabel={
          cycle?.pitchFormatLabel ?? "Five minutes to pitch, five for questions"
        }
        rubric={cycle?.finalRubric ?? []}
        finalists={finalists}
        canScore={roles.isJudge}
        resultsPublished={cycle?.resultsPublished ?? false}
      />
    </div>
  );
}
