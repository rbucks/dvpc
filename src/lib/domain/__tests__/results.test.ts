import { describe, expect, it } from "vitest";
import {
  buildLivePublishedEntries,
  buildLiveResultBadge,
  formatFounderNames,
} from "@/lib/domain/results";
import type { CyclePrize } from "@/db/schema";

const samplePrizes: CyclePrize[] = [
  {
    rank: "1st",
    placeLabel: "Grand Prize",
    amount: "1,000",
    title: "First Place",
    description: "",
  },
  {
    rank: "2nd",
    placeLabel: "Runner-up",
    amount: "500",
    title: "Second Place",
    description: "",
  },
  {
    rank: "3rd",
    placeLabel: "Third",
    amount: "250",
    title: "Third Place",
    description: "",
  },
  {
    rank: "peoples_choice",
    placeLabel: "Audience",
    amount: "50",
    title: "People's Choice",
    description: "",
  },
];

describe("formatFounderNames", () => {
  it("puts the lead founder first and joins with commas and ampersand", () => {
    expect(
      formatFounderNames([
        { fullName: "Valentin Albrecht", isLead: false },
        { fullName: "Suvd Budragchaa", isLead: true },
        { fullName: "Ravipat Rodphothong", isLead: false },
      ])
    ).toBe("Suvd Budragchaa, Valentin Albrecht & Ravipat Rodphothong");
  });

  it("handles solo founders, two founders, duplicates, and blanks", () => {
    expect(formatFounderNames([{ fullName: "Arzo Kaifi", isLead: true }])).toBe(
      "Arzo Kaifi"
    );
    expect(
      formatFounderNames([
        { fullName: "Alice Chen", isLead: true },
        { fullName: "Bob Lee", isLead: false },
      ])
    ).toBe("Alice Chen & Bob Lee");
    expect(
      formatFounderNames([
        { fullName: "  Alice Chen ", isLead: true },
        { fullName: "alice chen", isLead: false },
        { fullName: "   ", isLead: false },
      ])
    ).toBe("Alice Chen");
    expect(formatFounderNames([])).toBe("");
  });
});

describe("buildLiveResultBadge & buildLivePublishedEntries", () => {
  it("formats prize-aware badges matching historical cycles", () => {
    expect(buildLiveResultBadge("1st", false, samplePrizes)).toEqual({
      badge: "1st · $1,000",
      awardKind: "winner-1",
    });
    expect(buildLiveResultBadge("2nd", false, samplePrizes)).toEqual({
      badge: "2nd · $500",
      awardKind: "winner-2",
    });
    expect(buildLiveResultBadge(null, true, samplePrizes)).toEqual({
      badge: "People's Choice · $50",
      awardKind: "winner-pc",
    });
    expect(buildLiveResultBadge("2nd", true, samplePrizes)).toEqual({
      badge: "2nd · $500",
      awardKind: "winner-2",
      secondBadge: "People's Choice · $50",
    });
    expect(buildLiveResultBadge(null, false, samplePrizes)).toEqual({
      badge: "Finalist",
      awardKind: "finalist",
    });
  });

  it("sorts winners ahead of finalists and populates founder names", () => {
    const entries = buildLivePublishedEntries(
      [
        {
          id: "a1",
          businessName: "Zeta Robotics",
          summary: "Warehouse bots.",
          college: "LMC",
          awardRank: null,
          isPeoplesChoiceWinner: false,
          members: [{ fullName: "Jordan Lee", isLead: true }],
        },
        {
          id: "a2",
          businessName: "Alpha Solar",
          summary: "Balcony micro-solar.",
          college: "DVC",
          awardRank: "1st",
          isPeoplesChoiceWinner: false,
          members: [
            { fullName: "Maya Lin", isLead: true },
            { fullName: "Chris Park", isLead: false },
          ],
        },
        {
          id: "a3",
          businessName: "CrowdFav Cafe",
          summary: "Cold brew truck.",
          college: "CCC",
          awardRank: null,
          isPeoplesChoiceWinner: true,
          members: [{ fullName: "Devon Brooks", isLead: true }],
        },
      ],
      samplePrizes
    );

    expect(entries.map((e) => e.teamName)).toEqual([
      "Alpha Solar",
      "CrowdFav Cafe",
      "Zeta Robotics",
    ]);
    expect(entries[0]).toMatchObject({
      badge: "1st · $1,000",
      awardKind: "winner-1",
      founders: "Maya Lin & Chris Park",
      collegeOrCity: "DVC",
    });
    expect(entries[1]).toMatchObject({
      badge: "People's Choice · $50",
      awardKind: "winner-pc",
      founders: "Devon Brooks",
    });
    expect(entries[2]).toMatchObject({
      badge: "Finalist",
      awardKind: "finalist",
      founders: "Jordan Lee",
    });
  });
});
