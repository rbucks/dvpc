import { describe, expect, it } from "vitest";
import {
  canDeleteApplication,
  canWithdrawApplication,
  formatSubmissionReceiptEmail,
  validateApplicationSubmission,
} from "@/lib/domain/application";

const validBase = {
  businessName: "Delta Grounds Coffee Cart",
  summary: "Mobile espresso cart serving Diablo Valley commuters.",
  ideaDescription: "Detailed business plan with customer discovery interviews.",
  rationale: "42 campus interviews completed.",
  college: "Diablo Valley College",
  courseEnrolledConfirmed: true,
  isExistingBusiness: false,
  underRevenueCapConfirmed: false,
  isRepeatEntrant: false,
  newConceptConfirmed: false,
  ipAgreementConfirmed: true,
  initialDeckUrl: "/api/uploads/4cd/2027/app_1-initial.pdf",
  externalDeckUrl: null,
  maxSlides: 15,
  existingBusinessCapUsd: 25000,
};

describe("validateApplicationSubmission", () => {
  it("passes when required fields and uploaded PDF deck are present", () => {
    const res = validateApplicationSubmission(validBase);
    expect(res.ok).toBe(true);
    expect(res.fieldErrors).toEqual({});
  });

  it("rejects submission when only externalDeckUrl is provided without an uploaded PDF", () => {
    const res = validateApplicationSubmission({
      ...validBase,
      initialDeckUrl: null,
      externalDeckUrl: "https://docs.google.com/presentation/d/abc123",
    });
    expect(res.ok).toBe(false);
    expect(res.fieldErrors.deck).toMatch(/PDF pitch deck/i);
  });

  it("enforces conditional existing business and repeat entrant attestations", () => {
    const res = validateApplicationSubmission({
      ...validBase,
      isExistingBusiness: true,
      underRevenueCapConfirmed: false,
      isRepeatEntrant: true,
      newConceptConfirmed: false,
    });
    expect(res.ok).toBe(false);
    expect(res.fieldErrors.underRevenueCapConfirmed).toBeTruthy();
    expect(res.fieldErrors.newConceptConfirmed).toBeTruthy();
  });

  it("enforces character limits on summary and description", () => {
    const res = validateApplicationSubmission({
      ...validBase,
      summary: "a".repeat(401),
      ideaDescription: "b".repeat(8001),
    });
    expect(res.ok).toBe(false);
    expect(res.fieldErrors.summary).toBeTruthy();
    expect(res.fieldErrors.ideaDescription).toBeTruthy();
  });
});

describe("canDeleteApplication", () => {
  it("allows owner to delete draft applications only", () => {
    expect(canDeleteApplication("draft", true).ok).toBe(true);
    expect(canDeleteApplication("draft", false).ok).toBe(false);
    expect(canDeleteApplication("submitted", true).ok).toBe(false);
    expect(canDeleteApplication("under_review", true).ok).toBe(false);
    expect(canDeleteApplication("finalist", true).ok).toBe(false);
  });
});

describe("canWithdrawApplication", () => {
  it("allows lead owner to withdraw submitted, under_review, alternate, and finalist entries before final phase", () => {
    expect(canWithdrawApplication("submitted", "open", true).ok).toBe(true);
    expect(canWithdrawApplication("under_review", "screening", true).ok).toBe(
      true
    );
    expect(canWithdrawApplication("alternate", "mentoring", true).ok).toBe(
      true
    );
    expect(canWithdrawApplication("finalist", "mentoring", true).ok).toBe(true);
  });

  it("blocks draft, already-withdrawn, not_selected, and non-owner withdrawals", () => {
    expect(canWithdrawApplication("draft", "open", true).ok).toBe(false);
    expect(canWithdrawApplication("withdrawn", "open", true).ok).toBe(false);
    expect(canWithdrawApplication("not_selected", "mentoring", true).ok).toBe(
      false
    );
    expect(canWithdrawApplication("submitted", "open", false).ok).toBe(false);
  });

  it("locks all withdrawals once cycle reaches final or completed phase", () => {
    expect(canWithdrawApplication("finalist", "final", true).ok).toBe(false);
    expect(canWithdrawApplication("finalist", "completed", true).ok).toBe(
      false
    );
    expect(canWithdrawApplication("alternate", "final", true).ok).toBe(false);
    expect(canWithdrawApplication("submitted", "completed", true).ok).toBe(
      false
    );
  });
});

describe("formatSubmissionReceiptEmail", () => {
  it("includes reference ID, timestamp, slide count, team list, and next milestone", () => {
    const email = formatSubmissionReceiptEmail({
      recipientName: "Alex Rivera",
      applicationId: "app_xyz123",
      businessName: "Delta Grounds",
      tenantName: "The 4CD Pitch Competition",
      tenantShortName: "4CD Pitch",
      tenantSlug: "4cd",
      cycleYear: 2027,
      submittedAt: new Date("2027-10-15T18:30:00Z"),
      slideCount: 12,
      maxSlides: 15,
      deckFilename: "delta-grounds.pdf",
      members: [
        { fullName: "Alex Rivera", college: "DVC", isLead: true },
        { fullName: "Sam Patel", college: "LMC", isLead: false },
      ],
      nextMilestoneLabel: "Finalists Announced",
      nextMilestoneDate: new Date("2027-11-05T16:00:00Z"),
      baseUrl: "https://www.4cdpitch.com",
    });

    expect(email.subject).toContain("Delta Grounds");
    expect(email.text).toContain("app_xyz123");
    expect(email.text).toContain("12 / 15 slides");
    expect(email.text).toContain("Alex Rivera (Lead)");
    expect(email.text).toContain("Sam Patel");
    expect(email.text).toContain("Finalists Announced");
    expect(String(email.html)).toContain("app_xyz123");
    expect(String(email.html)).toContain("https://www.4cdpitch.com/4cd/dashboard");
  });
});
