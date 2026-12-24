import { redirect, notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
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
      cycleYear: cycles.year,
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
              }
            : null
        }
        applications={appRows}
      />
    </div>
  );
}
