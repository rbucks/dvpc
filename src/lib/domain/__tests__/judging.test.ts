import { describe, it, expect } from "vitest";
import {
  computeFinalLeaderboard,
  computePeoplesChoiceTally,
} from "../judging";
import { DEFAULT_FINAL_RUBRIC } from "../rubric";

describe("final judging and peoples choice tally", () => {
  it("computes isolated Round 2 averages and detects ties", () => {
    const finalists = [
      { id: "f1", businessName: "One", pitchOrder: 1, awardRank: null },
      { id: "f2", businessName: "Two", pitchOrder: 2, awardRank: null },
    ];
    const judges = [
      { userId: "j1", name: "Judge 1", email: "j1@example.com" },
      { userId: "j2", name: "Judge 2", email: "j2@example.com" },
    ];
    const scores = [
      {
        applicationId: "f1",
        judgeUserId: "j1",
        judgeName: null,
        scores: { demeanor_delivery: 8, problem_solution: 8, market_analysis: 8, conclusion_ask: 8, deck_quality: 8 },
        totalScore: 40,
        notes: null,
        isDraft: false,
        submittedAt: "2027-11-19",
      },
      {
        applicationId: "f2",
        judgeUserId: "j1",
        judgeName: null,
        scores: { demeanor_delivery: 8, problem_solution: 8, market_analysis: 8, conclusion_ask: 8, deck_quality: 8 },
        totalScore: 40,
        notes: null,
        isDraft: false,
        submittedAt: "2027-11-19",
      },
    ];
    const board = computeFinalLeaderboard(finalists, judges, scores, DEFAULT_FINAL_RUBRIC);
    expect(board[0].averageScore).toBe(40);
    expect(board[0].isTie).toBe(true);
    expect(board[1].isTie).toBe(true);
    expect(board[0].rank).toBe(1);
    expect(board[1].rank).toBe(1);
  });

  it("computes People's Choice percentages and leaders", () => {
    const tally = computePeoplesChoiceTally(
      [
        { id: "f1", businessName: "One" },
        { id: "f2", businessName: "Two" },
      ],
      { f1: 3, f2: 1 }
    );
    expect(tally.totalVotes).toBe(4);
    expect(tally.rows[0].businessName).toBe("One");
    expect(tally.rows[0].percentage).toBe(75);
    expect(tally.rows[0].isLeader).toBe(true);
    expect(tally.rows[1].isLeader).toBe(false);
  });
});
