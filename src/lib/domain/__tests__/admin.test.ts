import { describe, expect, it } from "vitest";
import {
  isoToDatetimeLocalValue,
  nextAlternateOrder,
  parseOptionalDateInput,
  reorderPitchOrder,
  sortAlternatesByOrder,
  sortByPitchOrder,
  validateCycleDates,
  validateDeadlineOverrideInput,
} from "@/lib/domain/admin";

describe("parseOptionalDateInput & validateDeadlineOverrideInput", () => {
  it("clears empty or null inputs cleanly", () => {
    expect(parseOptionalDateInput(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalDateInput("")).toEqual({ ok: true, value: null });
    expect(validateDeadlineOverrideInput("   ")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("parses valid ISO strings and rejects garbage", () => {
    const valid = validateDeadlineOverrideInput("2027-11-05T19:00:00Z");
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value?.toISOString()).toBe("2027-11-05T19:00:00.000Z");
    }

    const bad = validateDeadlineOverrideInput("not-a-date");
    expect(bad.ok).toBe(false);
  });
});

describe("validateCycleDates", () => {
  it("accepts chronologically ordered milestone dates", () => {
    const res = validateCycleDates({
      opensAt: new Date("2027-09-15T09:00:00-07:00"),
      deadlineAt: new Date("2027-11-01T23:59:59-07:00"),
      finalistsAnnouncedAt: new Date("2027-11-05T09:00:00-07:00"),
      finalEventAt: new Date("2027-11-19T08:30:00-08:00"),
    });
    expect(res.ok).toBe(true);
  });

  it("rejects inverted opensAt/deadlineAt or announced/final dates", () => {
    expect(
      validateCycleDates({
        opensAt: new Date("2027-11-02T00:00:00Z"),
        deadlineAt: new Date("2027-11-01T00:00:00Z"),
      }).ok
    ).toBe(false);

    expect(
      validateCycleDates({
        deadlineAt: new Date("2027-11-10T00:00:00Z"),
        finalistsAnnouncedAt: new Date("2027-11-05T00:00:00Z"),
      }).ok
    ).toBe(false);

    expect(
      validateCycleDates({
        finalistsAnnouncedAt: new Date("2027-11-20T00:00:00Z"),
        finalEventAt: new Date("2027-11-19T00:00:00Z"),
      }).ok
    ).toBe(false);
  });
});

describe("pitch and alternate ordering helpers", () => {
  it("reorders pitch IDs immutably and handles boundaries", () => {
    const ids = ["a", "b", "c"];
    expect(reorderPitchOrder(ids, 1, "up")).toEqual(["b", "a", "c"]);
    expect(reorderPitchOrder(ids, 1, "down")).toEqual(["a", "c", "b"]);
    expect(reorderPitchOrder(ids, 0, "up")).toEqual(["a", "b", "c"]);
    expect(reorderPitchOrder(ids, 2, "down")).toEqual(["a", "b", "c"]);
    expect(ids).toEqual(["a", "b", "c"]);
  });

  it("sorts finalists by pitchOrder with nulls last, then alphabetically", () => {
    const sorted = sortByPitchOrder([
      { id: "3", businessName: "Zebra", pitchOrder: null },
      { id: "1", businessName: "Beta", pitchOrder: 2 },
      { id: "2", businessName: "Alpha", pitchOrder: 1 },
      { id: "4", businessName: "Acorn", pitchOrder: null },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["2", "1", "4", "3"]);
  });

  it("sorts alternates and computes next waitlist order", () => {
    const alts = [
      { id: "a1", businessName: "Beta", alternateOrder: 2 },
      { id: "a2", businessName: "Alpha", alternateOrder: null },
      { id: "a3", businessName: "Gamma", alternateOrder: 1 },
    ];
    expect(sortAlternatesByOrder(alts).map((x) => x.id)).toEqual([
      "a3",
      "a1",
      "a2",
    ]);
    expect(nextAlternateOrder(alts)).toBe(3);
    expect(nextAlternateOrder([])).toBe(1);
  });

  it("formats ISO dates for datetime-local inputs", () => {
    expect(isoToDatetimeLocalValue(null)).toBe("");
    expect(isoToDatetimeLocalValue("bad")).toBe("");
    expect(isoToDatetimeLocalValue("2027-11-01T18:30:00Z")).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
    );
  });
});
