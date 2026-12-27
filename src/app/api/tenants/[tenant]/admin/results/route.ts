import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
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

/** Send all four winners each time, with null for none: they replace what was saved. */
const winner = z.string().min(1).nullable();
const resultsSchema = z.object({
  /** The cycle the winners were chosen in. */
  cycleId: z.string().min(1),
  firstPlaceId: winner,
  secondPlaceId: winner,
  thirdPlaceId: winner,
  peoplesChoiceId: winner,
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
  if (parsed.cycleId !== cycle.id) {
    return NextResponse.json(
      {
        error:
          "The active cycle has changed, so nothing was saved. Refresh the page and choose the winners again.",
        code: "CYCLE_CHANGED",
      },
      { status: 409 }
    );
  }

  const places = [parsed.firstPlaceId, parsed.secondPlaceId, parsed.thirdPlaceId];
  const placed = places.filter((id) => typeof id === "string");
  if (new Set(placed).size !== placed.length) {
    return NextResponse.json(
      { error: "A team can win only one place. Nothing was saved." },
      { status: 400 }
    );
  }

  const refused = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: cycle.id },
    (current) => current.isAdmin,
    async (tx) => {
      const entries = await lockApplications(tx, cycle.id);

      // The organizer chose from a list that may be out of date. Do not leave a winner out
      // or give an award to a team that has withdrawn.
      const winners = parsed.peoplesChoiceId ? [...placed, parsed.peoplesChoiceId] : placed;
      const finalists = new Set(
        entries.filter((e) => e.status === "finalist").map((e) => e.id)
      );
      if (winners.some((id) => !finalists.has(id))) {
        return NextResponse.json(
          {
            error:
              "One of the winners is no longer a finalist. Nothing was saved. Refresh the page and check the winners.",
            code: "WINNER_NOT_FINALIST",
          },
          { status: 409 }
        );
      }

      // Clear existing awards for this cycle first
      await tx
        .update(applications)
        .set({ awardRank: null, isPeoplesChoiceWinner: false })
        .where(eq(applications.cycleId, cycle.id));

      const ranks = ["1st", "2nd", "3rd"] as const;
      for (const [i, awardRank] of ranks.entries()) {
        const id = places[i];
        if (!id) continue;
        await tx.update(applications).set({ awardRank }).where(eq(applications.id, id));
      }
      if (parsed.peoplesChoiceId) {
        await tx
          .update(applications)
          .set({ isPeoplesChoiceWinner: true })
          .where(eq(applications.id, parsed.peoplesChoiceId));
      }

      if (parsed.publish !== undefined) {
        await tx
          .update(cycles)
          .set({
            resultsPublished: parsed.publish,
            ...(parsed.publish ? { phase: "completed" as const } : {}),
            updatedAt: new Date(),
          })
          .where(eq(cycles.id, cycle.id));
      }
      return null;
    }
  );
  return refused ?? NextResponse.json({ ok: true });
}
