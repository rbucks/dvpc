import type { CyclePhase } from "@/db/schema";

export interface CycleWindowFields {
  phase: CyclePhase | string;
  opensAt?: Date | null;
  deadlineAt?: Date | null;
}

export type CycleWindowReason =
  | "open"
  | "override"
  | "not_yet_open"
  | "deadline_passed"
  | "closed_phase";

export function getCycleApplicationWindowStatus(
  cycle: CycleWindowFields,
  overrideUntil?: Date | null,
  now: Date = new Date()
): { isOpen: boolean; reason: CycleWindowReason } {
  const nowMs = now.getTime();
  if (overrideUntil && overrideUntil.getTime() > nowMs) {
    return { isOpen: true, reason: "override" };
  }
  if (cycle.phase !== "open") {
    return { isOpen: false, reason: "closed_phase" };
  }
  if (cycle.opensAt && cycle.opensAt.getTime() > nowMs) {
    return { isOpen: false, reason: "not_yet_open" };
  }
  if (cycle.deadlineAt && cycle.deadlineAt.getTime() < nowMs) {
    return { isOpen: false, reason: "deadline_passed" };
  }
  return { isOpen: true, reason: "open" };
}

export function isDeadlineOpenForCycle(
  cycle: CycleWindowFields,
  overrideUntil?: Date | null,
  now: Date = new Date()
): boolean {
  return getCycleApplicationWindowStatus(cycle, overrideUntil, now).isOpen;
}

/**
 * Finalist Action Center (final deck upload, YouTube URL, attendance confirmation,
 * and withdrawals) locks once the live final begins or the cycle completes.
 */
export function isFinalistActionLocked(phase: CyclePhase | string): boolean {
  return phase === "final" || phase === "completed";
}

/**
 * Anonymized screener coaching feedback becomes visible to applicants once
 * the competition cycle moves past Round 1 screening.
 */
export function isScreenerFeedbackVisible(phase: CyclePhase | string): boolean {
  return phase === "mentoring" || phase === "final" || phase === "completed";
}

/**
 * Whether finalists and their founders may be shown to the public: once the cycle
 * reaches mentoring or the final, or its results are published. The homepage, the
 * ballot page and the vote API all use this.
 */
export function areFinalistsPublic(cycle: {
  phase: CyclePhase | string;
  resultsPublished: boolean;
}): boolean {
  return (
    cycle.resultsPublished ||
    cycle.phase === "mentoring" ||
    cycle.phase === "final"
  );
}
