import { describe, expect, it } from "vitest";
import {
  AWARDS, pickWinner, reviewWinners, selectedWinners, teamInTwoPlaces, type AwardPicks,
  type AwardResults, type Winners,
} from "../award-picks";

const NONE: Winners = { first: "", second: "", third: "", peoplesChoice: "" };
const NAMES: Record<string, string> = { a: "Alpha", b: "Beta", c: "Gamma", d: "Delta" };

function results(saved: Partial<Winners> = {}, teams = ["a", "b", "c", "d"], cycle = "2027"): AwardResults {
  const rank = (id: string) =>
    id === saved.first ? "1st" : id === saved.second ? "2nd" : id === saved.third ? "3rd" : null;
  return {
    cycle: { id: cycle },
    leaderboard: teams.map((id) => ({
      applicationId: id, businessName: NAMES[id], awardRank: rank(id),
    })),
    peoplesChoice: { savedWinnerId: saved.peoplesChoice ?? null },
  };
}
const picks = (chosen: Partial<Winners>, cycle = "2027") =>
  Object.entries(chosen).reduce<AwardPicks | null>(
    (all, [award, id]) => pickWinner(all, cycle, award as (typeof AWARDS)[number], id), null
  );

describe("selectedWinners", () => {
  it("starts empty, and from the saved winners after a reload", () => {
    expect(selectedWinners(results(), null)).toEqual(NONE);
    const saved = { first: "a", second: "b", third: "c", peoplesChoice: "d" };
    expect(selectedWinners(results(saved), null)).toEqual(saved);
  });

  // The old screen refilled all three places on every load while 1st was empty.
  it.each(AWARDS)("keeps an unsaved %s when another organizer has saved different winners", (award) => {
    const theirs = results({ first: "a", second: "b", third: "c", peoplesChoice: "a" });
    expect(selectedWinners(theirs, picks({ [award]: "d" }))[award]).toBe("d");
    expect(selectedWinners(theirs, picks({ [award]: "" }))[award]).toBe("");
  });

  it("does not carry picks into another cycle, or back", () => {
    const mine = picks({ first: "a", peoplesChoice: "b" });
    const other = results({ second: "c" }, undefined, "2028");
    expect(selectedWinners(other, mine)).toEqual({ ...NONE, second: "c" });
    const later = pickWinner(mine, "2028", "third", "d");
    expect(selectedWinners(other, later)).toEqual({ ...NONE, second: "c", third: "d" });
    expect(selectedWinners(results(), later)).toEqual(NONE);
  });

  it("drops a team that is no longer a finalist, without falling back to the saved one", () => {
    const left = results({ first: "a" }, ["a", "b", "c"]);
    expect(selectedWinners(left, picks({ first: "d" })).first).toBe("");
  });
});

describe("reviewWinners", () => {
  it("lists all four, and says which are empty", () => {
    const lines = reviewWinners(results({ first: "a", peoplesChoice: "a" }), picks({ second: "b" }));
    expect(lines.map((l) => [l.label, l.team, l.notice])).toEqual([
      ["1st Place", "Alpha", null],
      ["2nd Place", "Beta", null],
      ["3rd Place", null, null],
      ["People's Choice", "Alpha", null],
    ]);
  });

  it("points out a replaced choice, a cleared one and a team that has left", () => {
    const saved = results({ first: "a", second: "b" }, ["a", "b", "c"]);
    const lines = reviewWinners(saved, picks({ first: "c", second: "", third: "d" }));
    expect(lines.map((l) => l.notice)).toEqual([
      "This replaces the saved choice, Alpha.",
      "This replaces the saved choice, Beta.",
      "The team you chose is no longer a finalist.",
      null,
    ]);
  });
});

describe("teamInTwoPlaces", () => {
  it("finds a repeated team but allows a place together with People's Choice", () => {
    expect(teamInTwoPlaces(results(), { ...NONE, first: "a", third: "a" })).toBe("Alpha");
    expect(teamInTwoPlaces(results(), { ...NONE, first: "a", peoplesChoice: "a" })).toBeNull();
    expect(teamInTwoPlaces(results(), NONE)).toBeNull();
  });
});
