import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { judgeRecusals, screeningAssignments, user } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/** Someone who may not see or score an entry, whichever role they stepped back in. */
export interface Recusal {
  applicationId: string;
  judgeUserId: string;
  accountName: string;
  reason: string;
  /** It was made as a screener and carries over to the final. */
  fromScreening: boolean;
  /** Whether it deleted a submitted final score. Null if that was not recorded. */
  removedScore: boolean | null;
}

const CARRIED = "jr_screening_";

/**
 * The id of the judge recusal that records the final score a screening recusal deleted. It
 * names the assignment, so that undoing that recusal can remove this record with it and
 * leave a recusal the person made as a judge alone.
 */
export const carriedRecusalId = (assignmentId: string) => `${CARRIED}${assignmentId}`;

/**
 * Every recusal in a cycle, or one person's, once for each person and entry. The conflict is
 * the same in both roles, so a recusal as a screener also holds for the final. It is read
 * from the screening assignment each time and belongs to the account: it does not matter
 * when or how that account became a judge, and it ends when the assignment's recusal does.
 */
export async function findRecusals(
  cycleId: string,
  userId?: string,
  tx: Tx | typeof db = db
): Promise<Recusal[]> {
  const asScreener = await tx
    .select({
      applicationId: screeningAssignments.applicationId,
      judgeUserId: screeningAssignments.screenerUserId,
      accountName: user.name,
      reason: screeningAssignments.recusalReason,
    })
    .from(screeningAssignments)
    .innerJoin(user, eq(user.id, screeningAssignments.screenerUserId))
    .where(
      and(
        eq(screeningAssignments.cycleId, cycleId),
        eq(screeningAssignments.status, "recused"),
        userId ? eq(screeningAssignments.screenerUserId, userId) : undefined
      )
    );
  const asJudge = await tx
    .select({
      id: judgeRecusals.id,
      applicationId: judgeRecusals.applicationId,
      judgeUserId: judgeRecusals.judgeUserId,
      accountName: user.name,
      reason: judgeRecusals.reason,
      removedScore: judgeRecusals.removedScore,
    })
    .from(judgeRecusals)
    .innerJoin(user, eq(user.id, judgeRecusals.judgeUserId))
    .where(
      and(
        eq(judgeRecusals.cycleId, cycleId),
        userId ? eq(judgeRecusals.judgeUserId, userId) : undefined
      )
    );
  const found = new Map<string, Recusal>();
  const key = (r: { applicationId: string; judgeUserId: string }) => `${r.applicationId}:${r.judgeUserId}`;
  for (const r of asScreener) {
    found.set(key(r), {
      ...r,
      reason: r.reason || "No reason given",
      fromScreening: true,
      removedScore: false,
    });
  }
  // What someone said as a judge comes before what they said as a screener.
  for (const { id, ...r } of asJudge) {
    const fromScreening = id.startsWith(CARRIED);
    const reason = (fromScreening && found.get(key(r))?.reason) || r.reason;
    found.set(key(r), { ...r, reason, fromScreening });
  }
  return [...found.values()];
}

/** The entries in a cycle that this person recused themselves from, in either role. */
export async function recusedEntries(userId: string, cycleId: string): Promise<Set<string>> {
  return new Set((await findRecusals(cycleId, userId)).map((r) => r.applicationId));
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
