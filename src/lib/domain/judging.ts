import type { RubricCriterion } from "./rubric";

export interface FinalistInput {
  id: string;
  businessName: string;
  pitchOrder: number | null;
  awardRank: string | null;
}

export interface JudgeInput {
  userId: string;
  name: string;
  /** No longer an active judge. Their submitted scores still count. */
  removed?: boolean;
  /** Other active entries of the same account, which do not count again. */
  otherEntries?: string[];
}

/** A judge's place on the roster. One account can have several, each from its own invite. */
export interface JudgeEntry {
  id: string;
  userId: string | null;
  invitedEmail: string;
  displayName: string | null;
  isActive: boolean;
  isStandIn: boolean;
  acceptedAt: Date | null;
}

export const entryName = (e: Pick<JudgeEntry, "displayName" | "invitedEmail">) =>
  e.displayName || e.invitedEmail;

/**
 * Whether `a` speaks for an account rather than `b`. An ordinary entry comes before a
 * stand-in one, because that judge owes a score for every team. After that the entry
 * accepted first, so that a later invite does not rename a judge during the final.
 */
function comesFirst(a: JudgeEntry, b: JudgeEntry): number {
  if (a.isStandIn !== b.isStandIn) return a.isStandIn ? 1 : -1;
  return (
    (a.acceptedAt?.getTime() ?? Infinity) - (b.acceptedAt?.getTime() ?? Infinity) ||
    (a.id < b.id ? -1 : 1)
  );
}

/**
 * The active judges, one entry for each account, so that nobody counts twice. An invite
 * nobody has accepted belongs to no account yet and is kept as it is.
 */
export function onePerAccount<T extends JudgeEntry>(entries: T[]): (T & { others: T[] })[] {
  const active = entries.filter((e) => e.isActive);
  return active.flatMap((e) => {
    const same = active.filter((x) => x.id === e.id || (e.userId && x.userId === e.userId));
    const [first, ...others] = same.sort(comesFirst);
    return first.id === e.id ? [{ ...e, others }] : [];
  });
}

export interface SameJudge {
  /** The name of the entry that counts. */
  countsAs: string;
  others: { name: string; email: string; isActive: boolean }[];
}

/**
 * For a judge entry whose account has another one, of which at least one is active: the
 * other entries and the name the judge counts under. Otherwise null.
 */
export function sameJudge(entry: JudgeEntry, judges: JudgeEntry[]): SameJudge | null {
  if (!entry.userId) return null;
  const all = judges.filter((j) => j.userId === entry.userId);
  const [counted] = onePerAccount(all);
  const others = all.filter((j) => j.id !== entry.id);
  if (!counted || others.length === 0) return null;
  return {
    countsAs: entryName(counted),
    others: others.map((o) => ({ name: entryName(o), email: o.invitedEmail, isActive: o.isActive })),
  };
}

export interface JudgeScoreRecord {
  applicationId: string;
  judgeUserId: string;
  /** Set when the judge was removed. */
  judgeName: string | null;
  scores: Record<string, number>;
  totalScore: number;
  notes: string | null;
  isDraft: boolean;
  submittedAt: string | null;
}

export interface FinalLeaderboardRow {
  applicationId: string;
  businessName: string;
  pitchOrder: number | null;
  awardRank: string | null;
  rank: number;
  isTie: boolean;
  submittedJudgeCount: number;
  draftJudgeCount: number;
  averageScore: number | null;
  criterionAverages: Record<string, number | null>;
  judgeScores: {
    judgeUserId: string;
    judgeName: string;
    removed: boolean;
    recusalReason: string | null;
    /** They recused as a screener, which holds for the final too. */
    recusedAsScreener: boolean;
    totalScore: number | null;
    isDraft: boolean;
    submitted: boolean;
    scores: Record<string, number>;
    notes: string | null;
  }[];
}

export interface RecusalRecord {
  applicationId: string;
  judgeUserId: string;
  reason: string;
  fromScreening?: boolean;
}

/** A published result does not change by itself, so judging stops until it is taken back. */
export const JUDGING_CLOSED = {
  error:
    "Results are published, so judging is closed. Nothing was saved. If something must change, ask the organizer to take the results back to draft first.",
  code: "RESULTS_PUBLISHED",
};

/** A submitted score of an account that is not among the judges shown, so it is not counted. */
export interface UncountedScore {
  businessName: string;
  account: string;
}

export function findUncountedScores(
  finalists: Pick<FinalistInput, "id" | "businessName">[],
  judges: Pick<JudgeInput, "userId">[],
  scores: (Pick<JudgeScoreRecord, "applicationId" | "judgeUserId" | "isDraft" | "submittedAt"> & {
    account: string;
  })[]
): UncountedScore[] {
  const counted = new Set(judges.map((j) => j.userId));
  return finalists.flatMap((f) =>
    scores
      .filter((s) => s.applicationId === f.id && isSubmitted(s) && !counted.has(s.judgeUserId))
      .map((s) => ({ businessName: f.businessName, account: s.account }))
  );
}

/** A recusal that took a submitted score with it. */
export interface RemovedScore {
  businessName: string;
  judge: string;
  /** False for a recusal made before the app recorded whether a score was deleted. */
  known: boolean;
}

export function findRemovedScores(
  finalists: Pick<FinalistInput, "id" | "businessName">[],
  recusals: { applicationId: string; judge: string; removedScore: boolean | null }[]
): RemovedScore[] {
  return finalists.flatMap((f) =>
    recusals
      .filter((r) => r.applicationId === f.id && r.removedScore !== false)
      .map((r) => ({ businessName: f.businessName, judge: r.judge, known: r.removedScore === true }))
  );
}

export interface MissingScores {
  applicationId: string;
  businessName: string;
  judges: { name: string; why: "no score" | "draft only" | "has not accepted the invite" }[];
}

/**
 * The scores still missing, by team. A judge who recused from a team owes it nothing. A
 * stand-in is expected to score only once they have started judging.
 */
export function findMissingScores(
  finalists: Pick<FinalistInput, "id" | "businessName">[],
  judges: { userId: string | null; name: string; isStandIn: boolean }[],
  scores: Pick<JudgeScoreRecord, "applicationId" | "judgeUserId" | "isDraft" | "submittedAt">[],
  recusals: Pick<RecusalRecord, "applicationId" | "judgeUserId">[]
): MissingScores[] {
  const expected = judges.filter(
    (j) => !j.isStandIn || scores.some((s) => s.judgeUserId === j.userId)
  );
  return finalists
    .map((f) => ({
      applicationId: f.id,
      businessName: f.businessName,
      judges: expected.flatMap((j) => {
        const isThis = (r: { applicationId: string; judgeUserId: string }) =>
          r.applicationId === f.id && r.judgeUserId === j.userId;
        const score = scores.find(isThis);
        if (recusals.some(isThis) || (score && isSubmitted(score))) return [];
        const why = !j.userId
          ? ("has not accepted the invite" as const)
          : score
            ? ("draft only" as const)
            : ("no score" as const);
        return [{ name: j.name, why }];
      }),
    }))
    .filter((f) => f.judges.length > 0);
}

const isSubmitted = (s: Pick<JudgeScoreRecord, "isDraft" | "submittedAt">) => !s.isDraft && Boolean(s.submittedAt);

/**
 * Everyone whose scores are shown: the active judges, then each judge who has since been
 * removed or deactivated but had submitted a score. Someone added back with the same
 * account is an active judge again, with the same scores.
 */
export function judgesWithRemoved(
  active: JudgeInput[],
  scores: JudgeScoreRecord[]
): JudgeInput[] {
  const known = new Set(active.map((j) => j.userId));
  const removed: JudgeInput[] = [];
  for (const s of scores) {
    if (known.has(s.judgeUserId) || !s.judgeName || !isSubmitted(s)) continue;
    known.add(s.judgeUserId);
    removed.push({ userId: s.judgeUserId, name: s.judgeName, removed: true, otherEntries: [] });
  }
  return [...active, ...removed];
}

/**
 * Computes strictly Round-2-only final judging leaderboard and completion matrix.
 * NEVER accepts or mixes Round 1 screening scores.
 */
export function computeFinalLeaderboard(
  finalists: FinalistInput[],
  judges: JudgeInput[],
  scores: JudgeScoreRecord[],
  rubric: RubricCriterion[],
  recusals: RecusalRecord[] = []
): FinalLeaderboardRow[] {
  const byAppAndJudge = new Map<string, JudgeScoreRecord>();
  for (const s of scores) {
    byAppAndJudge.set(`${s.applicationId}:${s.judgeUserId}`, s);
  }

  const rows: FinalLeaderboardRow[] = finalists.map((f) => {
    const judgeEntries = judges.map((j) => {
      const rec = byAppAndJudge.get(`${f.id}:${j.userId}`);
      const removed = Boolean(j.removed);
      const recusal = recusals.find((r) => r.applicationId === f.id && r.judgeUserId === j.userId);
      const recusalReason = recusal?.reason ?? null;
      const recusedAsScreener = recusal?.fromScreening ?? false;
      // A removed judge cannot finish a draft, so it is left out.
      if (!rec || (removed && !isSubmitted(rec))) {
        return {
          judgeUserId: j.userId,
          judgeName: j.name,
          removed,
          recusalReason,
          recusedAsScreener,
          totalScore: null,
          isDraft: false,
          submitted: false,
          scores: {} as Record<string, number>,
          notes: null,
        };
      }
      return {
        judgeUserId: j.userId,
        judgeName: j.name,
        removed,
        recusalReason,
        recusedAsScreener,
        totalScore: rec.totalScore,
        isDraft: rec.isDraft,
        submitted: isSubmitted(rec),
        scores: rec.scores,
        notes: rec.notes,
      };
    });

    const submittedEntries = judgeEntries.filter((e) => e.submitted && e.totalScore !== null);
    const draftEntries = judgeEntries.filter((e) => e.isDraft);

    const averageScore =
      submittedEntries.length > 0
        ? Math.round(
            (submittedEntries.reduce((sum, e) => sum + (e.totalScore ?? 0), 0) /
              submittedEntries.length) *
              100
          ) / 100
        : null;

    const criterionAverages: Record<string, number | null> = {};
    for (const c of rubric) {
      const vals = submittedEntries
        .map((e) => e.scores[c.key])
        .filter((v): v is number => typeof v === "number");
      criterionAverages[c.key] =
        vals.length > 0
          ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) /
            100
          : null;
    }

    return {
      applicationId: f.id,
      businessName: f.businessName,
      pitchOrder: f.pitchOrder,
      awardRank: f.awardRank,
      rank: 0,
      isTie: false,
      submittedJudgeCount: submittedEntries.length,
      draftJudgeCount: draftEntries.length,
      averageScore,
      criterionAverages,
      judgeScores: judgeEntries,
    };
  });

  rows.sort((a, b) => {
    if (a.averageScore === null && b.averageScore === null) {
      return (a.pitchOrder ?? 999) - (b.pitchOrder ?? 999);
    }
    if (a.averageScore === null) return 1;
    if (b.averageScore === null) return -1;
    if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
    return (a.pitchOrder ?? 999) - (b.pitchOrder ?? 999);
  });

  const scoreCounts = new Map<number, number>();
  for (const r of rows) {
    if (r.averageScore !== null) {
      scoreCounts.set(r.averageScore, (scoreCounts.get(r.averageScore) ?? 0) + 1);
    }
  }

  let currentRank = 0;
  let lastScore: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    const sc = rows[i].averageScore;
    if (sc === null) {
      rows[i].rank = i + 1;
      rows[i].isTie = false;
    } else {
      if (sc === lastScore) {
        rows[i].rank = currentRank;
      } else {
        currentRank = i + 1;
        rows[i].rank = currentRank;
        lastScore = sc;
      }
      rows[i].isTie = (scoreCounts.get(sc) ?? 0) > 1;
    }
  }

  return rows;
}

export interface PeoplesChoiceTallyRow {
  applicationId: string;
  businessName: string;
  votes: number;
  percentage: number;
  isLeader: boolean;
}

export function computePeoplesChoiceTally(
  finalists: { id: string; businessName: string }[],
  voteCountsByAppId: Record<string, number>
): { totalVotes: number; rows: PeoplesChoiceTallyRow[] } {
  const totalVotes = Object.values(voteCountsByAppId).reduce(
    (sum, n) => sum + n,
    0
  );
  const raw = finalists.map((f) => ({
    applicationId: f.id,
    businessName: f.businessName,
    votes: voteCountsByAppId[f.id] ?? 0,
  }));
  const maxVotes = raw.reduce((m, r) => Math.max(m, r.votes), 0);

  raw.sort((a, b) =>
    b.votes !== a.votes
      ? b.votes - a.votes
      : a.businessName.localeCompare(b.businessName)
  );

  return {
    totalVotes,
    rows: raw.map((r) => ({
      ...r,
      percentage:
        totalVotes > 0 ? Math.round((r.votes / totalVotes) * 1000) / 10 : 0,
      isLeader: maxVotes > 0 && r.votes === maxVotes,
    })),
  };
}
