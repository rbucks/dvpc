export interface RubricCriterion {
  key: string;
  label: string;
  description: string;
  maxPoints: number;
}

/**
 * An average as people see it. Ranks and ties use the same two decimals, so two teams that
 * look equal are always shown as equal.
 */
export const showAverage = (average: number | null) =>
  average === null ? "—" : average.toFixed(2);

export const DEFAULT_SCREENING_RUBRIC: RubricCriterion[] = [
  {
    key: "clean_formatting",
    label: "Clean formatting",
    description: "Fonts, layout, sentence and paragraph structure.",
    maxPoints: 10,
  },
  {
    key: "quality_of_writing",
    label: "Quality of writing",
    description: "Professional, grammar, punctuation, etc.",
    maxPoints: 10,
  },
  {
    key: "business_idea",
    label: "Description of business idea",
    description:
      "How likely is this idea going to become a real business (feasibility / viability)? Description of product or service? Market size and potential?",
    maxPoints: 10,
  },
  {
    key: "rationale_supporting_info",
    label: "Rationale & supporting information",
    description:
      "How much, if any, supporting information was provided to justify the idea?",
    maxPoints: 10,
  },
  {
    key: "slide_deck_draft",
    label: "Initial slide deck draft / outline",
    description:
      "Did the slide deck address all necessary components for the pitch?",
    maxPoints: 10,
  },
];

export const DEFAULT_FINAL_RUBRIC: RubricCriterion[] = [
  {
    key: "demeanor_delivery",
    label: "Demeanor & delivery",
    description:
      "Appropriate language and logical flow? Supported by data and/or examples? Confidence and sincerity?",
    maxPoints: 10,
  },
  {
    key: "problem_solution",
    label: "Problem–solution statement",
    description:
      "Is the description of the proposed problem clear and the proposed solution viable?",
    maxPoints: 10,
  },
  {
    key: "market_analysis",
    label: "Market analysis & plan",
    description:
      "Product/service described with market sizing and potential? Information and/or data on traction?",
    maxPoints: 10,
  },
  {
    key: "conclusion_ask",
    label: "Conclusion",
    description: 'Was the "ask" specific, clear, and convincing?',
    maxPoints: 10,
  },
  {
    key: "deck_quality",
    label: "Quality & clarity of slide deck",
    description:
      "Formatting, easy to read and understand, thorough with supporting data and information.",
    maxPoints: 10,
  },
];

export function getRubricMaxPoints(rubric: RubricCriterion[]): number {
  return rubric.reduce((sum, item) => sum + item.maxPoints, 0);
}

export interface ScoreValidationResult {
  ok: true;
  normalized: Record<string, number>;
  totalScore: number;
}

export interface ScoreValidationError {
  ok: false;
  error: string;
}

export function validateAndSumRubricScores(
  rubric: RubricCriterion[],
  input: Record<string, unknown>,
  requireAllCriteria: boolean
): ScoreValidationResult | ScoreValidationError {
  const normalized: Record<string, number> = {};
  let totalScore = 0;

  for (const criterion of rubric) {
    const raw = input[criterion.key];
    if (raw === undefined || raw === null || raw === "") {
      if (requireAllCriteria) {
        return {
          ok: false,
          error: `Missing score for "${criterion.label}".`,
        };
      }
      continue;
    }

    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      return {
        ok: false,
        error: `Score for "${criterion.label}" must be a whole number.`,
      };
    }

    if (num < 0 || num > criterion.maxPoints) {
      return {
        ok: false,
        error: `Score for "${criterion.label}" must be between 0 and ${criterion.maxPoints}.`,
      };
    }

    normalized[criterion.key] = num;
    totalScore += num;
  }

  return { ok: true, normalized, totalScore };
}
