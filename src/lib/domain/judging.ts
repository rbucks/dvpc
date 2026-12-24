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
  email: string;
}

export interface JudgeScoreRecord {
  applicationId: string;
  judgeUserId: string;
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
    totalScore: number | null;
    isDraft: boolean;
    submitted: boolean;
    scores: Record<string, number>;
    notes: string | null;
  }[];
}

/**
 * Computes strictly Round-2-only final judging leaderboard and completion matrix.
 * NEVER accepts or mixes Round 1 screening scores.
 */
export function computeFinalLeaderboard(
  finalists: FinalistInput[],
  judges: JudgeInput[],
  scores: JudgeScoreRecord[],
  rubric: RubricCriterion[]
): FinalLeaderboardRow[] {
  const byAppAndJudge = new Map<string, JudgeScoreRecord>();
  for (const s of scores) {
    byAppAndJudge.set(`${s.applicationId}:${s.judgeUserId}`, s);
  }

  const rows: FinalLeaderboardRow[] = finalists.map((f) => {
    const judgeEntries = judges.map((j) => {
      const rec = byAppAndJudge.get(`${f.id}:${j.userId}`);
      if (!rec) {
        return {
          judgeUserId: j.userId,
          judgeName: j.name,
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
        totalScore: rec.totalScore,
        isDraft: rec.isDraft,
        submitted: !rec.isDraft && Boolean(rec.submittedAt),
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
