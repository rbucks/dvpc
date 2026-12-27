import { describe, it, expect } from "vitest";
import {
  computeBalancedAssignments,
  computeScreeningLeaderboard,
} from "../screening";

describe("screening assignments and leaderboard", () => {
  it("assigns 2 distinct balanced screeners per app and skips recusals & conflicts", () => {
    const apps = Array.from({ length: 6 }, (_, i) => ({
      id: `app_${i}`,
      leadEmail: `lead${i}@student.edu`,
      teamEmails: i === 0 ? ["scr1@faculty.edu"] : [],
    }));
    const screeners = [
      { userId: "s1", email: "scr1@faculty.edu" },
      { userId: "s2", email: "scr2@faculty.edu" },
      { userId: "s3", email: "scr3@faculty.edu" },
      { userId: "s4", email: "scr4@faculty.edu" },
    ];
    const proposed = computeBalancedAssignments(
      apps,
      screeners,
      [{ applicationId: "app_1", screenerUserId: "s2", status: "recused" }],
      2
    );
    expect(proposed).toHaveLength(12);
    // app_0 never gets s1 (email conflict)
    expect(
      proposed.some((p) => p.applicationId === "app_0" && p.screenerUserId === "s1")
    ).toBe(false);
    // app_1 never gets s2 (recused)
    expect(
      proposed.some((p) => p.applicationId === "app_1" && p.screenerUserId === "s2")
    ).toBe(false);
    // Check balance (max diff <= 1)
    const counts = new Map<string, number>();
    for (const p of proposed) {
      counts.set(p.screenerUserId, (counts.get(p.screenerUserId) ?? 0) + 1);
    }
    const vals = Array.from(counts.values());
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThanOrEqual(1);
  });

  it("flags discrepancies >= 10 pts and multi-entry conflicts in top N", () => {
    const rows = computeScreeningLeaderboard(
      [
        {
          id: "a1",
          businessName: "Alpha",
          leadName: "Alex",
          leadEmail: "alex@example.com",
          leadPhone: "+19255550101",
          college: "DVC",
          status: "under_review",
          teamEmails: [],
          teamNames: ["Alex"],
          assignedCount: 2,
          recusedCount: 0,
          submittedScores: [
            { assignmentId: "x1", screenerUserId: "s1", screenerName: "S1", totalScore: 46, scores: {}, notes: null, submittedAt: "2027-11-02" },
            { assignmentId: "x2", screenerUserId: "s2", screenerName: "S2", totalScore: 34, scores: {}, notes: null, submittedAt: "2027-11-02" },
          ],
        },
        {
          id: "a2",
          businessName: "Beta",
          leadName: "Jordan",
          leadEmail: "jordan@example.com",
          leadPhone: "+19255550102",
          college: "LMC",
          status: "under_review",
          teamEmails: ["alex@example.com"],
          teamNames: ["Jordan", "Alex"],
          assignedCount: 2,
          recusedCount: 0,
          submittedScores: [
            { assignmentId: "x3", screenerUserId: "s1", screenerName: "S1", totalScore: 38, scores: {}, notes: null, submittedAt: "2027-11-02" },
            { assignmentId: "x4", screenerUserId: "s2", screenerName: "S2", totalScore: 40, scores: {}, notes: null, submittedAt: "2027-11-02" },
          ],
        },
      ],
      10,
      10
    );

    const alpha = rows.find((r) => r.id === "a1")!;
    const beta = rows.find((r) => r.id === "a2")!;
    expect(alpha.averageScore).toBe(40);
    expect(alpha.discrepancyFlag).toBe(true);
    expect(alpha.multiEntryConflict).toBe(true);
    expect(beta.multiEntryConflict).toBe(true);
    expect(beta.discrepancyFlag).toBe(false);
  });
});
