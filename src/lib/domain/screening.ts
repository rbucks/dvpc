export interface AssignmentCandidateApplication {
  id: string;
  leadEmail: string;
  teamEmails: string[];
}

export interface ExistingAssignment {
  applicationId: string;
  screenerUserId: string;
  status: "assigned" | "recused";
  /** True once the review itself is submitted (not a draft). */
  completed?: boolean;
}

/**
 * Whether an assignment still counts as one of an entry's reviews: it is finished,
 * or its screener is still on the panel and can finish it.
 */
export function countsTowardReviews(
  assignment: Pick<ExistingAssignment, "screenerUserId" | "status" | "completed">,
  activeScreenerIds: ReadonlySet<string>
): boolean {
  return (
    assignment.status === "assigned" &&
    (Boolean(assignment.completed) ||
      activeScreenerIds.has(assignment.screenerUserId))
  );
}

export interface ScreenerCandidate {
  userId: string;
  email: string;
}

export interface ProposedAssignment {
  applicationId: string;
  screenerUserId: string;
}

/**
 * Computes balanced N-screeners-per-application assignments.
 * Respects existing active assignments, replaces unfinished ones whose screener has
 * left the panel, skips recused screener pairs,
 * and avoids assigning a screener whose email matches the applicant or any team member.
 */
export function computeBalancedAssignments(
  applications: AssignmentCandidateApplication[],
  screeners: ScreenerCandidate[],
  existing: ExistingAssignment[],
  targetPerApplication = 2
): ProposedAssignment[] {
  if (screeners.length === 0 || applications.length === 0) return [];

  const activeIds = new Set(screeners.map((s) => s.userId));
  const workload = new Map<string, number>();
  for (const s of screeners) {
    workload.set(s.userId, 0);
  }

  const activeByApp = new Map<string, Set<string>>();
  const recusedByApp = new Map<string, Set<string>>();

  for (const ex of existing) {
    if (ex.status === "recused") {
      if (!recusedByApp.has(ex.applicationId)) {
        recusedByApp.set(ex.applicationId, new Set());
      }
      recusedByApp.get(ex.applicationId)!.add(ex.screenerUserId);
    } else if (countsTowardReviews(ex, activeIds)) {
      if (!activeByApp.has(ex.applicationId)) {
        activeByApp.set(ex.applicationId, new Set());
      }
      activeByApp.get(ex.applicationId)!.add(ex.screenerUserId);
      if (workload.has(ex.screenerUserId)) {
        workload.set(ex.screenerUserId, workload.get(ex.screenerUserId)! + 1);
      }
    }
  }

  const proposed: ProposedAssignment[] = [];

  for (const app of applications) {
    const active = activeByApp.get(app.id) ?? new Set<string>();
    const recused = recusedByApp.get(app.id) ?? new Set<string>();
    const conflictEmails = new Set(
      [app.leadEmail, ...app.teamEmails].map((e) => e.toLowerCase().trim())
    );

    const needed = Math.max(0, targetPerApplication - active.size);
    for (let i = 0; i < needed; i++) {
      const eligible = screeners
        .filter(
          (s) =>
            !active.has(s.userId) &&
            !recused.has(s.userId) &&
            !conflictEmails.has(s.email.toLowerCase().trim())
        )
        .sort((a, b) => {
          const diff = (workload.get(a.userId) ?? 0) - (workload.get(b.userId) ?? 0);
          if (diff !== 0) return diff;
          return a.userId.localeCompare(b.userId);
        });

      const chosen = eligible[0];
      if (!chosen) break;

      active.add(chosen.userId);
      activeByApp.set(app.id, active);
      workload.set(chosen.userId, (workload.get(chosen.userId) ?? 0) + 1);
      proposed.push({
        applicationId: app.id,
        screenerUserId: chosen.userId,
      });
    }
  }

  return proposed;
}

export interface ScreeningScoreInput {
  assignmentId: string;
  screenerUserId: string;
  screenerName: string;
  totalScore: number;
  scores: Record<string, number>;
  notes: string | null;
  submittedAt: string | null;
}

export interface ScreeningLeaderboardInputApp {
  id: string;
  businessName: string;
  leadName: string;
  leadEmail: string;
  leadPhone: string | null;
  college: string;
  status: string;
  pitchOrder?: number | null;
  alternateOrder?: number | null;
  teamEmails: string[];
  teamNames: string[];
  submittedScores: ScreeningScoreInput[];
  assignedCount: number;
  recusedCount: number;
}

export interface ScreeningLeaderboardRow extends ScreeningLeaderboardInputApp {
  rank: number;
  reviewCount: number;
  averageScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  spread: number;
  discrepancyFlag: boolean;
  multiEntryConflict: boolean;
  conflictWithAppIds: string[];
}

/**
 * Ranks applications by mean screening score, flags discrepancies (spread >= discrepancyThreshold),
 * and detects multi-entry student conflicts across the top N (same email appearing as lead or teammate).
 */
export function computeScreeningLeaderboard(
  apps: ScreeningLeaderboardInputApp[],
  topN = 10,
  discrepancyThreshold = 10
): ScreeningLeaderboardRow[] {
  const rows: ScreeningLeaderboardRow[] = apps.map((app) => {
    const totals = app.submittedScores.map((s) => s.totalScore);
    const reviewCount = totals.length;
    const averageScore =
      reviewCount > 0
        ? Math.round((totals.reduce((a, b) => a + b, 0) / reviewCount) * 100) /
          100
        : null;
    const minScore = reviewCount > 0 ? Math.min(...totals) : null;
    const maxScore = reviewCount > 0 ? Math.max(...totals) : null;
    const spread =
      minScore !== null && maxScore !== null ? maxScore - minScore : 0;

    return {
      ...app,
      rank: 0,
      reviewCount,
      averageScore,
      minScore,
      maxScore,
      spread,
      discrepancyFlag: reviewCount >= 2 && spread >= discrepancyThreshold,
      multiEntryConflict: false,
      conflictWithAppIds: [],
    };
  });

  rows.sort((a, b) => {
    if (a.averageScore === null && b.averageScore === null) {
      return a.businessName.localeCompare(b.businessName);
    }
    if (a.averageScore === null) return 1;
    if (b.averageScore === null) return -1;
    if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
    if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
    return a.businessName.localeCompare(b.businessName);
  });

  let currentRank = 0;
  let lastScore: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].averageScore === null) {
      rows[i].rank = i + 1;
    } else if (rows[i].averageScore === lastScore) {
      rows[i].rank = currentRank;
    } else {
      currentRank = i + 1;
      rows[i].rank = currentRank;
      lastScore = rows[i].averageScore;
    }
  }

  // Detect multi-entry conflicts within topN OR among already promoted finalists
  const contenderSlice = rows.filter(
    (r, idx) => idx < topN || r.status === "finalist"
  );
  const emailToAppIds = new Map<string, string[]>();
  for (const r of contenderSlice) {
    const emails = new Set(
      [r.leadEmail, ...r.teamEmails]
        .map((e) => e.toLowerCase().trim())
        .filter(Boolean)
    );
    for (const email of emails) {
      if (!emailToAppIds.has(email)) emailToAppIds.set(email, []);
      emailToAppIds.get(email)!.push(r.id);
    }
  }

  const conflictsByApp = new Map<string, Set<string>>();
  for (const appIds of emailToAppIds.values()) {
    if (appIds.length < 2) continue;
    for (const id of appIds) {
      if (!conflictsByApp.has(id)) conflictsByApp.set(id, new Set());
      for (const other of appIds) {
        if (other !== id) conflictsByApp.get(id)!.add(other);
      }
    }
  }

  for (const r of rows) {
    const conflicts = conflictsByApp.get(r.id);
    if (conflicts && conflicts.size > 0) {
      r.multiEntryConflict = true;
      r.conflictWithAppIds = Array.from(conflicts);
    }
  }

  return rows;
}
