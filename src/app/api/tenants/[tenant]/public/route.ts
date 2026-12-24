import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { cycles, applications } from "@/db/schema";
import { getActiveCycleForTenant, getTenantBySlug } from "@/lib/session";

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
    }[]
  > = {};

  for (const c of allCycles) {
    if (c.resultsPublished && c.archivedFinalists.length === 0) {
      const finalists = await db
        .select({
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
      publishedFinalistsByCycle[c.id] = finalists;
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
      marketingContent: tenant.marketingContent,
      requirePhoneVerification: tenant.requirePhoneVerification,
    },
    activeCycle,
    cycles: allCycles,
    publishedFinalistsByCycle,
  });
}
