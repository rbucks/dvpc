import { describe, it, expect } from "vitest";
import {
  DEFAULT_SCREENING_RUBRIC,
  DEFAULT_FINAL_RUBRIC,
  getRubricMaxPoints,
  validateAndSumRubricScores,
} from "../rubric";

describe("rubric scoring validation", () => {
  it("defaults both rubrics to 50 points across 5 criteria", () => {
    expect(DEFAULT_SCREENING_RUBRIC).toHaveLength(5);
    expect(DEFAULT_FINAL_RUBRIC).toHaveLength(5);
    expect(getRubricMaxPoints(DEFAULT_SCREENING_RUBRIC)).toBe(50);
    expect(getRubricMaxPoints(DEFAULT_FINAL_RUBRIC)).toBe(50);
  });

  it("sums valid complete screening scores", () => {
    const res = validateAndSumRubricScores(
      DEFAULT_SCREENING_RUBRIC,
      {
        clean_formatting: 8,
        quality_of_writing: 9,
        business_idea: 10,
        rationale_supporting_info: 7,
        slide_deck_draft: 9,
      },
      true
    );
    expect(res).toEqual({
      ok: true,
      normalized: {
        clean_formatting: 8,
        quality_of_writing: 9,
        business_idea: 10,
        rationale_supporting_info: 7,
        slide_deck_draft: 9,
      },
      totalScore: 43,
    });
  });

  it("rejects missing criteria on final submit", () => {
    const res = validateAndSumRubricScores(
      DEFAULT_FINAL_RUBRIC,
      { demeanor_delivery: 8 },
      true
    );
    expect(res.ok).toBe(false);
  });

  it("allows partial scores when saving a draft", () => {
    const res = validateAndSumRubricScores(
      DEFAULT_FINAL_RUBRIC,
      { demeanor_delivery: 8 },
      false
    );
    expect(res).toEqual({
      ok: true,
      normalized: { demeanor_delivery: 8 },
      totalScore: 8,
    });
  });

  it("rejects out-of-range scores", () => {
    const res = validateAndSumRubricScores(
      DEFAULT_SCREENING_RUBRIC,
      { clean_formatting: 11 },
      false
    );
    expect(res.ok).toBe(false);
  });
});
