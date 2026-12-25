import { describe, expect, it } from "vitest";
import {
  getCycleApplicationWindowStatus,
  isDeadlineOpenForCycle,
  isFinalistActionLocked,
  isScreenerFeedbackVisible,
} from "@/lib/domain/cycle";

describe("isDeadlineOpenForCycle", () => {
  const now = new Date("2027-10-01T12:00:00Z");

  it("returns true when phase is open and now is within opensAt..deadlineAt", () => {
    const cycle = {
      phase: "open",
      opensAt: new Date("2027-09-15T00:00:00Z"),
      deadlineAt: new Date("2027-11-01T23:59:59Z"),
    };
    expect(isDeadlineOpenForCycle(cycle, null, now)).toBe(true);
    expect(getCycleApplicationWindowStatus(cycle, null, now).reason).toBe(
      "open"
    );
  });

  it("returns false when opensAt is still in the future", () => {
    const cycle = {
      phase: "open",
      opensAt: new Date("2027-10-15T00:00:00Z"),
      deadlineAt: new Date("2027-11-01T23:59:59Z"),
    };
    expect(isDeadlineOpenForCycle(cycle, null, now)).toBe(false);
    expect(getCycleApplicationWindowStatus(cycle, null, now).reason).toBe(
      "not_yet_open"
    );
  });

  it("returns false when deadlineAt has passed", () => {
    const cycle = {
      phase: "open",
      opensAt: new Date("2027-09-01T00:00:00Z"),
      deadlineAt: new Date("2027-09-30T23:59:59Z"),
    };
    expect(isDeadlineOpenForCycle(cycle, null, now)).toBe(false);
    expect(getCycleApplicationWindowStatus(cycle, null, now).reason).toBe(
      "deadline_passed"
    );
  });

  it("returns false when cycle phase is not open", () => {
    const cycle = {
      phase: "screening",
      opensAt: new Date("2027-09-01T00:00:00Z"),
      deadlineAt: new Date("2027-11-01T23:59:59Z"),
    };
    expect(isDeadlineOpenForCycle(cycle, null, now)).toBe(false);
    expect(getCycleApplicationWindowStatus(cycle, null, now).reason).toBe(
      "closed_phase"
    );
  });

  it("respects deadlineOverrideUntil even after deadline or in screening phase", () => {
    const cycle = {
      phase: "screening",
      opensAt: new Date("2027-09-01T00:00:00Z"),
      deadlineAt: new Date("2027-09-30T23:59:59Z"),
    };
    const futureOverride = new Date("2027-10-05T00:00:00Z");
    const expiredOverride = new Date("2027-09-30T00:00:00Z");

    expect(isDeadlineOpenForCycle(cycle, futureOverride, now)).toBe(true);
    expect(
      getCycleApplicationWindowStatus(cycle, futureOverride, now).reason
    ).toBe("override");
    expect(isDeadlineOpenForCycle(cycle, expiredOverride, now)).toBe(false);
  });
});

describe("isFinalistActionLocked", () => {
  it("locks only during final and completed phases", () => {
    expect(isFinalistActionLocked("open")).toBe(false);
    expect(isFinalistActionLocked("screening")).toBe(false);
    expect(isFinalistActionLocked("mentoring")).toBe(false);
    expect(isFinalistActionLocked("final")).toBe(true);
    expect(isFinalistActionLocked("completed")).toBe(true);
  });
});

describe("isScreenerFeedbackVisible", () => {
  it("exposes anonymized screener feedback only after screening completes", () => {
    expect(isScreenerFeedbackVisible("upcoming")).toBe(false);
    expect(isScreenerFeedbackVisible("open")).toBe(false);
    expect(isScreenerFeedbackVisible("screening")).toBe(false);
    expect(isScreenerFeedbackVisible("mentoring")).toBe(true);
    expect(isScreenerFeedbackVisible("final")).toBe(true);
    expect(isScreenerFeedbackVisible("completed")).toBe(true);
  });
});
