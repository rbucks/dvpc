import type { PeoplesChoiceTallyRow } from "./judging";

export interface PeoplesChoiceResults {
  rows: PeoplesChoiceTallyRow[];
  /** The winner stored with the draft or published results, if any. */
  savedWinnerId: string | null;
}

const votes = (n: number) => `${n} ${n === 1 ? "vote" : "votes"}`;

/**
 * Compares the selection with the current count. It is only a notice: the organizer may
 * publish a team that is not in front. It also exposes drafts saved when the screen
 * still filled in the leader, which look the same as a deliberate choice.
 */
export function peoplesChoiceStatus(
  { rows }: Pick<PeoplesChoiceResults, "rows">,
  selectedId: string
): { warn: boolean; text: string } {
  const selected = rows.find((r) => r.applicationId === selectedId);
  const leaders = rows.filter((r) => r.isLeader);
  const top = leaders[0]?.votes ?? 0;
  const names = (list: PeoplesChoiceTallyRow[]) =>
    list.map((r) => r.businessName).join(" and ");
  const lead = leaders.length === 1 ? "leads" : "lead";

  if (!selected) {
    const none = "No People's Choice winner is selected.";
    return leaders.length === 0
      ? { warn: false, text: `${none} There are no votes yet.` }
      : { warn: true, text: `${none} ${names(leaders)} ${lead} with ${votes(top)}.` };
  }
  const name = selected.businessName;
  if (leaders.length === 0) {
    return { warn: true, text: `${name} is selected, but there are no votes yet.` };
  }
  if (!selected.isLeader) {
    return {
      warn: true,
      text: `${name} is selected with ${votes(selected.votes)}, but ${names(leaders)} ${lead} with ${top}.`,
    };
  }
  const others = leaders.filter((r) => r !== selected);
  return others.length > 0
    ? { warn: true, text: `${name} is selected and tied with ${names(others)} at ${votes(top)}.` }
    : { warn: false, text: `${name} is selected and leads with ${votes(top)}.` };
}
