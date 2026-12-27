import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { cycles, applications, applicationMembers } from "@/db/schema";
import { asksForPhoneCode, getActiveCycleForTenant, getTenantBySlug } from "@/lib/session";
import { formatFounderNames } from "@/lib/domain/results";
import { currentContent, withCurrentTimeline } from "@/lib/domain/retired-text";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const allCycles = await db
    .select()
    .from(cycles)
    .where(eq(cycles.tenantId, tenant.id))
    .orderBy(desc(cycles.year));

  const publishedFinalistsByCycle: Record<
    string,
    {
      businessName: string;
      summary: string;
      awardRank: string | null;
      isPeoplesChoiceWinner: boolean;
      college: string;
      founders: string;
    }[]
  > = {};

  for (const c of allCycles) {
    if (c.resultsPublished && c.archivedFinalists.length === 0) {
      const finalists = await db
        .select({
          id: applications.id,
          businessName: applications.businessName,
          summary: applications.summary,
          awardRank: applications.awardRank,
          isPeoplesChoiceWinner: applications.isPeoplesChoiceWinner,
          college: applications.college,
        })
        .from(applications)
        .where(
          and(
            eq(applications.cycleId, c.id),
            eq(applications.status, "finalist")
          )
        );

      const memberRows =
        finalists.length > 0
          ? await db
              .select({
                applicationId: applicationMembers.applicationId,
                fullName: applicationMembers.fullName,
                isLead: applicationMembers.isLead,
              })
              .from(applicationMembers)
              .where(
                inArray(
                  applicationMembers.applicationId,
                  finalists.map((f) => f.id)
                )
              )
          : [];

      const memberMap = new Map<
        string,
        { fullName: string; isLead: boolean }[]
      >();
      for (const m of memberRows) {
        const list = memberMap.get(m.applicationId) ?? [];
        list.push({ fullName: m.fullName, isLead: m.isLead });
        memberMap.set(m.applicationId, list);
      }

      publishedFinalistsByCycle[c.id] = finalists.map((f) => ({
        businessName: f.businessName,
        summary: f.summary,
        awardRank: f.awardRank,
        isPeoplesChoiceWinner: f.isPeoplesChoiceWinner,
        college: f.college,
        founders: formatFounderNames(memberMap.get(f.id) ?? []),
      }));
    }
  }

  return NextResponse.json({
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      shortName: tenant.shortName,
      theme: tenant.theme,
      colleges: tenant.colleges,
      marketingContent: currentContent(tenant.marketingContent),
      requirePhoneVerification: asksForPhoneCode(tenant),
    },
    activeCycle: activeCycle && withCurrentTimeline(activeCycle),
    cycles: allCycles.map(withCurrentTimeline),
    publishedFinalistsByCycle,
  });
}
