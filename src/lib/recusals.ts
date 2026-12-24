import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { judgeRecusals, screeningAssignments } from "@/db/schema";

/**
 * The entries in a cycle that this person recused themselves from, as a screener or as a
 * judge. Either one closes the deck to them in both roles: the conflict is the same.
 */
export async function recusedEntries(userId: string, cycleId: string): Promise<Set<string>> {
  const [asScreener, asJudge] = await Promise.all([
    db
      .select({ id: screeningAssignments.applicationId })
      .from(screeningAssignments)
      .where(
        and(
          eq(screeningAssignments.cycleId, cycleId),
          eq(screeningAssignments.screenerUserId, userId),
          eq(screeningAssignments.status, "recused")
        )
      ),
    db
      .select({ id: judgeRecusals.applicationId })
      .from(judgeRecusals)
      .where(and(eq(judgeRecusals.cycleId, cycleId), eq(judgeRecusals.judgeUserId, userId))),
  ]);
  return new Set([...asScreener, ...asJudge].map((r) => r.id));
}

/** Takes every address of a deck off an entry before it is sent to someone who recused. */
export function withoutDecks<
  T extends { initialDeckUrl?: string | null; finalDeckUrl?: string | null; externalDeckUrl?: string | null }
>(entry: T): T {
  return {
    ...entry,
    ...("initialDeckUrl" in entry && { initialDeckUrl: null }),
    ...("finalDeckUrl" in entry && { finalDeckUrl: null }),
    ...("externalDeckUrl" in entry && { externalDeckUrl: null }),
  };
}
