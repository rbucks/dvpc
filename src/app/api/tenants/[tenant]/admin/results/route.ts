import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { applications, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplications } from "@/lib/application-lock";
import { readJson } from "@/lib/request-body";

export const runtime = "nodejs";

const resultsSchema = z.object({
  firstPlaceId: z.string().optional().nullable(),
  secondPlaceId: z.string().optional().nullable(),
  thirdPlaceId: z.string().optional().nullable(),
  peoplesChoiceId: z.string().optional().nullable(),
  publish: z.boolean().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ error: "No active cycle." }, { status: 400 });

  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof resultsSchema>;
  try {
    parsed = resultsSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid results payload." }, { status: 400 });
  }

  const refused = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: cycle.id },
    (current) => current.isAdmin,
    async (tx) => {
      await lockApplications(tx, cycle.id);

      // Clear existing awards for this cycle first
      await tx
        .update(applications)
        .set({ awardRank: null, isPeoplesChoiceWinner: false })
        .where(eq(applications.cycleId, cycle.id));

      if (parsed.firstPlaceId) {
        await tx
          .update(applications)
          .set({ awardRank: "1st" })
          .where(
            and(
              eq(applications.id, parsed.firstPlaceId),
              eq(applications.cycleId, cycle.id)
            )
          );
      }
      if (parsed.secondPlaceId) {
        await tx
          .update(applications)
          .set({ awardRank: "2nd" })
          .where(
            and(
              eq(applications.id, parsed.secondPlaceId),
              eq(applications.cycleId, cycle.id)
            )
          );
      }
      if (parsed.thirdPlaceId) {
        await tx
          .update(applications)
          .set({ awardRank: "3rd" })
          .where(
            and(
              eq(applications.id, parsed.thirdPlaceId),
              eq(applications.cycleId, cycle.id)
            )
          );
      }
      if (parsed.peoplesChoiceId) {
        await tx
          .update(applications)
          .set({ isPeoplesChoiceWinner: true })
          .where(
            and(
              eq(applications.id, parsed.peoplesChoiceId),
              eq(applications.cycleId, cycle.id)
            )
          );
      }

      if (parsed.publish !== undefined) {
        await tx
          .update(cycles)
          .set({
            resultsPublished: parsed.publish,
            phase: parsed.publish ? "completed" : cycle.phase,
            updatedAt: new Date(),
          })
          .where(eq(cycles.id, cycle.id));
      }
      return null;
    }
  );

  return refused ?? NextResponse.json({ ok: true });
}
