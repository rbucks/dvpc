import { describe, expect, it } from "vitest";
import { computePeoplesChoiceTally } from "../judging";
import { peoplesChoiceStatus } from "../peoples-choice";

const teams = [
  { id: "a", businessName: "Alpha" },
  { id: "b", businessName: "Beta" },
  { id: "c", businessName: "Gamma" },
];
const tally = (votes: Record<string, number>, savedWinnerId: string | null = null, finalists = teams) => ({
  ...computePeoplesChoiceTally(finalists, votes),
  savedWinnerId,
});

describe("peoplesChoiceStatus", () => {
  it("warns that a saved early leader is no longer in front", () => {
    const status = peoplesChoiceStatus(tally({ a: 5, b: 9 }, "a"), "a");
    expect(status.warn).toBe(true);
    expect(status.text).toBe("Alpha is selected with 5 votes, but Beta leads with 9.");
  });

  it("confirms a selection that is in front", () => {
    expect(peoplesChoiceStatus(tally({ a: 5, b: 1 }), "a")).toEqual({
      warn: false, text: "Alpha is selected and leads with 5 votes.",
    });
  });

  it("points out a tie", () => {
    const status = peoplesChoiceStatus(tally({ a: 1, b: 1 }), "a");
    expect(status).toEqual({ warn: true, text: "Alpha is selected and tied with Beta at 1 vote." });
    expect(peoplesChoiceStatus(tally({ a: 4, b: 4 }), "c").text).toBe(
      "Gamma is selected with 0 votes, but Alpha and Beta lead with 4."
    );
  });

  it("says when nobody is selected or nobody has voted", () => {
    expect(peoplesChoiceStatus(tally({ b: 2 }), "")).toEqual({
      warn: true, text: "No People's Choice winner is selected. Beta leads with 2 votes.",
    });
    expect(peoplesChoiceStatus(tally({}), "")).toEqual({
      warn: false, text: "No People's Choice winner is selected. There are no votes yet.",
    });
    expect(peoplesChoiceStatus(tally({}), "a")).toEqual({
      warn: true, text: "Alpha is selected, but there are no votes yet.",
    });
  });
});
