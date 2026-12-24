export type Award = "first" | "second" | "third" | "peoplesChoice";

export const AWARD_LABELS: Record<Award, string> = {
  first: "1st Place",
  second: "2nd Place",
  third: "3rd Place",
  peoplesChoice: "People's Choice",
};
export const AWARDS = Object.keys(AWARD_LABELS) as Award[];

export type Winners = Record<Award, string>;

/** What the organizer chose and has not saved. "" means they chose nobody. */
export interface AwardPicks {
  /** Picks count only in the cycle they were made in. */
  cycleId: string;
  picks: Partial<Winners>;
}

export interface AwardResults {
  cycle: { id: string };
  /** Every current finalist, with the place saved for it. */
  leaderboard: { applicationId: string; businessName: string; awardRank: string | null }[];
  peoplesChoice: { savedWinnerId: string | null };
}

export function pickWinner(
  picks: AwardPicks | null,
  cycleId: string,
  award: Award,
  id: string
): AwardPicks {
  const before = picks?.cycleId === cycleId ? picks.picks : {};
  return { cycleId, picks: { ...before, [award]: id } };
}

/** The winners stored with the draft or published results, or "" for none. */
export function savedWinners({ leaderboard, peoplesChoice }: AwardResults): Winners {
  const holder = (rank: string) =>
    leaderboard.find((r) => r.awardRank === rank)?.applicationId ?? "";
  return {
    first: holder("1st"),
    second: holder("2nd"),
    third: holder("3rd"),
    peoplesChoice: peoplesChoice.savedWinnerId ?? "",
  };
}

const picksFor = (results: AwardResults, picks: AwardPicks | null) =>
  picks?.cycleId === results.cycle.id ? picks.picks : {};

/**
 * The team shown in each dropdown, or "" for none: the organizer's unsaved pick if there
 * is one, else the saved winner. Reloading the results never changes a pick, and the vote
 * count never fills one in. A pick that is no longer a finalist becomes none, not the
 * previously saved team.
 */
export function selectedWinners(results: AwardResults, picks: AwardPicks | null): Winners {
  const wanted: Winners = { ...savedWinners(results), ...picksFor(results, picks) };
  const finalists = new Set(results.leaderboard.map((r) => r.applicationId));
  for (const award of AWARDS) {
    if (!finalists.has(wanted[award])) wanted[award] = "";
  }
  return wanted;
}

export interface AwardLine {
  award: Award;
  label: string;
  team: string | null;
  /** What the organizer should know before saving, for example a replaced choice. */
  notice: string | null;
}

/** One line per award for the organizer to confirm. */
export function reviewWinners(results: AwardResults, picks: AwardPicks | null): AwardLine[] {
  const selected = selectedWinners(results, picks);
  const saved = savedWinners(results);
  const mine = picksFor(results, picks);
  const nameOf = (id: string) =>
    results.leaderboard.find((r) => r.applicationId === id)?.businessName ?? null;
  return AWARDS.map((award) => {
    const team = nameOf(selected[award]);
    const before = nameOf(saved[award]);
    let notice: string | null = null;
    if (mine[award] && !team) {
      notice = "The team you chose is no longer a finalist.";
    } else if (selected[award] !== saved[award] && before) {
      notice = `This replaces the saved choice, ${before}.`;
    }
    return { award, label: AWARD_LABELS[award], team, notice };
  });
}

/** The name of a team chosen for more than one place, or null. */
export function teamInTwoPlaces(results: AwardResults, winners: Winners): string | null {
  const places = [winners.first, winners.second, winners.third].filter(Boolean);
  const twice = places.find((id, i) => places.indexOf(id) !== i);
  return results.leaderboard.find((r) => r.applicationId === twice)?.businessName ?? null;
}
