import { describe, it, expect } from "vitest";
import {
  computeFinalLeaderboard,
  computePeoplesChoiceTally,
} from "../judging";
import { DEFAULT_FINAL_RUBRIC, showAverage } from "../rubric";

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

  it("treats averages that look equal at two decimals as a tie", () => {
    const board = (panels: [string, number][]) => {
      const judges = Array.from({ length: 13 }, (_, i) => ({ userId: `j${i}`, name: `Judge ${i}` }));
      // One point above 40 each, from the first judge.
      const scores = panels.flatMap(([applicationId, size]) =>
        judges.slice(0, size).map((j, i) => ({
          applicationId, judgeUserId: j.userId, judgeName: null, scores: {},
          totalScore: i === 0 ? 41 : 40, notes: null, isDraft: false, submittedAt: "2027-11-19",
        }))
      );
      const teams = panels.map(([id], i) => ({ id, businessName: id, pitchOrder: i, awardRank: null }));
      return computeFinalLeaderboard(teams, judges, scores, DEFAULT_FINAL_RUBRIC).map((r) => [
        r.applicationId, r.rank, r.isTie, showAverage(r.averageScore),
      ]);
    };
    // 40.0833 and 40.0769.
    expect(board([["twelve", 12], ["thirteen", 13]])).toEqual([
      ["twelve", 1, true, "40.08"], ["thirteen", 1, true, "40.08"],
    ]);
    // 40.3333 and 40.25.
    expect(board([["three", 3], ["four", 4]])).toEqual([
      ["three", 1, false, "40.33"], ["four", 2, false, "40.25"],
    ]);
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
