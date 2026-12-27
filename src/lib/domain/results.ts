import type { ArchivedFinalistEntry, AwardRank, CyclePrize } from "@/db/schema";

export interface MemberNameRow {
  fullName: string;
  isLead?: boolean | null;
}

/**
 * Formats a team's founder names consistently with historical archive entries,
 * putting the lead founder first and joining with commas + `&` before the final name.
 * Example: ["Alice Chen", "Bob Lee", "Cara Diaz"] -> "Alice Chen, Bob Lee & Cara Diaz"
 */
export function formatFounderNames(members: MemberNameRow[]): string {
  const sorted = [...members].sort((a, b) => {
    const al = a.isLead ? 0 : 1;
    const bl = b.isLead ? 0 : 1;
    return al - bl;
  });

  const seen = new Set<string>();
  const names: string[] = [];
  for (const m of sorted) {
    const cleaned = m.fullName.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(cleaned);
  }

  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export interface LiveFinalistRecord {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  awardRank: AwardRank | string | null;
  isPeoplesChoiceWinner: boolean;
  pitchOrder?: number | null;
  youtubeVideoUrl?: string | null;
  members: MemberNameRow[];
}

function formatPrizeAmount(amount?: string | null): string | null {
  if (!amount) return null;
  const trimmed = amount.trim();
  if (!trimmed) return null;
  return trimmed.startsWith("$") ? trimmed : `$${trimmed}`;
}

export function buildLiveResultBadge(
  awardRank: AwardRank | string | null,
  isPeoplesChoiceWinner: boolean,
  prizes: CyclePrize[] = []
): {
  badge: string;
  awardKind: NonNullable<ArchivedFinalistEntry["awardKind"]>;
  secondBadge?: string;
} {
  const prizeByRank = new Map<string, string | null>();
  for (const p of prizes) {
    prizeByRank.set(p.rank, formatPrizeAmount(p.amount));
  }

  const choiceAmount = prizeByRank.get("peoples_choice");
  const choiceBadge = choiceAmount ? `People's Choice · ${choiceAmount}` : "People's Choice";
  const second = isPeoplesChoiceWinner ? { secondBadge: choiceBadge } : {};

  if (awardRank === "1st") {
    const amt = prizeByRank.get("1st");
    return {
      badge: amt ? `1st · ${amt}` : "1st Place",
      awardKind: "winner-1",
      ...second,
    };
  }
  if (awardRank === "2nd") {
    const amt = prizeByRank.get("2nd");
    return {
      badge: amt ? `2nd · ${amt}` : "2nd Place",
      awardKind: "winner-2",
      ...second,
    };
  }
  if (awardRank === "3rd") {
    const amt = prizeByRank.get("3rd");
    return {
      badge: amt ? `3rd · ${amt}` : "3rd Place",
      awardKind: "winner-3",
      ...second,
    };
  }
  if (isPeoplesChoiceWinner) {
    return { badge: choiceBadge, awardKind: "winner-pc" };
  }

  return { badge: "Finalist", awardKind: "finalist" };
}

export function buildLivePublishedEntries(
  rows: LiveFinalistRecord[],
  prizes: CyclePrize[] = []
): ArchivedFinalistEntry[] {
  const rankWeight: Record<string, number> = { "1st": 1, "2nd": 2, "3rd": 3 };
  const sorted = [...rows].sort((a, b) => {
    const aw = a.awardRank
      ? rankWeight[a.awardRank] ?? 4
      : a.isPeoplesChoiceWinner
      ? 4
      : 5;
    const bw = b.awardRank
      ? rankWeight[b.awardRank] ?? 4
      : b.isPeoplesChoiceWinner
      ? 4
      : 5;
    if (aw !== bw) return aw - bw;
    return a.businessName.localeCompare(b.businessName);
  });

  return sorted.map((r) => {
    const awards = buildLiveResultBadge(
      r.awardRank,
      r.isPeoplesChoiceWinner,
      prizes
    );
    return {
      teamName: r.businessName,
      ...awards,
      description: r.summary,
      founders: formatFounderNames(r.members),
      collegeOrCity: r.college,
    };
  });
}

/**
 * Organizers save awards before the ceremony. Use this on every application sent to
 * its applicant so an award is present only once results are published. It also leaves
 * out the organizers' record of decision emails.
 */
export function hideDraftAwards<
  T extends {
    awardRank: string | null;
    isPeoplesChoiceWinner: boolean;
    decisionEmail?: unknown;
  },
>(application: T, resultsPublished: boolean): Omit<T, "decisionEmail"> {
  const visible = { ...application };
  delete visible.decisionEmail;
  if (resultsPublished) return visible;
  return { ...visible, awardRank: null, isPeoplesChoiceWinner: false };
}
