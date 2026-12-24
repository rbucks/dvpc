import type { ApplicationStatus, CyclePhase } from "@/db/schema";
import { isFinalistActionLocked } from "@/lib/domain/cycle";

export const SUMMARY_MAX_LENGTH = 400;
export const DESCRIPTION_MAX_LENGTH = 8000;
export const RATIONALE_MAX_LENGTH = 8000;

export interface ApplicationSubmissionInput {
  businessName: string;
  summary: string;
  ideaDescription: string;
  rationale?: string;
  college: string;
  courseEnrolledConfirmed: boolean;
  isExistingBusiness: boolean;
  underRevenueCapConfirmed: boolean;
  isRepeatEntrant: boolean;
  newConceptConfirmed: boolean;
  ipAgreementConfirmed: boolean;
  initialDeckUrl?: string | null;
  externalDeckUrl?: string | null;
  maxSlides: number;
  existingBusinessCapUsd: number;
}

export interface ApplicationValidationResult {
  ok: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
}

/**
 * Validates all required fields for submitting an application.
 * Crucially enforces a validated uploaded PDF deck (`initialDeckUrl`):
 * `externalDeckUrl` is strictly optional and NEVER bypasses the PDF requirement.
 */
export function validateApplicationSubmission(
  input: ApplicationSubmissionInput
): ApplicationValidationResult {
  const fieldErrors: Record<string, string> = {};

  if (!input.businessName.trim()) {
    fieldErrors.businessName = "Business or project name is required.";
  }
  if (!input.summary.trim()) {
    fieldErrors.summary = "One-sentence summary is required to submit.";
  } else if (input.summary.length > SUMMARY_MAX_LENGTH) {
    fieldErrors.summary = `Summary must be ${SUMMARY_MAX_LENGTH} characters or fewer.`;
  }
  if (!input.ideaDescription.trim()) {
    fieldErrors.ideaDescription =
      "Full description of your business idea is required to submit.";
  } else if (input.ideaDescription.length > DESCRIPTION_MAX_LENGTH) {
    fieldErrors.ideaDescription = `Description must be ${DESCRIPTION_MAX_LENGTH.toLocaleString()} characters or fewer.`;
  }
  if (input.rationale && input.rationale.length > RATIONALE_MAX_LENGTH) {
    fieldErrors.rationale = `Rationale must be ${RATIONALE_MAX_LENGTH.toLocaleString()} characters or fewer.`;
  }
  if (!input.college.trim()) {
    fieldErrors.college = "Lead applicant college is required.";
  }

  if (!input.initialDeckUrl) {
    fieldErrors.deck = `A validated PDF pitch deck (up to ${input.maxSlides} slides) is required to submit. External links are optional and cannot replace the PDF upload.`;
  }

  if (!input.courseEnrolledConfirmed) {
    fieldErrors.courseEnrolledConfirmed =
      "Please confirm your active course enrollment.";
  }
  if (input.isExistingBusiness && !input.underRevenueCapConfirmed) {
    fieldErrors.underRevenueCapConfirmed = `Existing businesses must confirm under $${input.existingBusinessCapUsd.toLocaleString()} in total assets or annual revenue.`;
  }
  if (input.isRepeatEntrant && !input.newConceptConfirmed) {
    fieldErrors.newConceptConfirmed =
      "Repeat entrants must confirm this is a different business concept.";
  }
  if (!input.ipAgreementConfirmed) {
    fieldErrors.ipAgreementConfirmed =
      "Please accept the ownership & promotional-use terms.";
  }

  const firstError = Object.values(fieldErrors)[0];
  if (firstError) {
    return { ok: false, error: firstError, fieldErrors };
  }

  return { ok: true, fieldErrors: {} };
}

export function canDeleteApplication(
  status: ApplicationStatus | string,
  isOwner: boolean
): { ok: boolean; error?: string; statusCode?: number } {
  if (!isOwner) {
    return {
      ok: false,
      error: "Only the lead applicant can delete this draft.",
      statusCode: 403,
    };
  }
  if (status !== "draft") {
    return {
      ok: false,
      error:
        "Only draft applications can be deleted. Use Withdraw for submitted entries.",
      statusCode: 400,
    };
  }
  return { ok: true };
}

const WITHDRAWABLE_STATUSES = new Set<string>([
  "submitted",
  "under_review",
  "finalist",
  "alternate",
]);

export function canWithdrawApplication(
  status: ApplicationStatus | string,
  cyclePhase: CyclePhase | string,
  isOwner: boolean
): { ok: boolean; error?: string; statusCode?: number } {
  if (!isOwner) {
    return {
      ok: false,
      error: "Only the lead applicant can withdraw this application.",
      statusCode: 403,
    };
  }
  if (isFinalistActionLocked(cyclePhase)) {
    return {
      ok: false,
      error: "Withdrawals are locked once the live final begins.",
      statusCode: 403,
    };
  }
  if (status === "draft") {
    return {
      ok: false,
      error: "Draft applications can be deleted directly instead of withdrawn.",
      statusCode: 400,
    };
  }
  if (!WITHDRAWABLE_STATUSES.has(status)) {
    return {
      ok: false,
      error: `Applications with status "${status}" cannot be withdrawn.`,
      statusCode: 400,
    };
  }
  return { ok: true };
}

export function zodIssuesToFieldErrors(
  issues: { path: PropertyKey[]; message: string }[]
): { error: string; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "form";
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  const firstKey = Object.keys(fieldErrors)[0];
  const firstMsg = firstKey ? fieldErrors[firstKey] : "Please check your application fields.";
  return {
    error: firstKey && firstKey !== "form" ? `${firstKey}: ${firstMsg}` : firstMsg,
    fieldErrors,
  };
}

export interface SubmissionReceiptEmailInput {
  recipientName: string;
  applicationId: string;
  businessName: string;
  tenantName: string;
  tenantShortName: string;
  tenantSlug: string;
  cycleYear: number;
  submittedAt: Date;
  slideCount: number | null;
  maxSlides: number;
  deckFilename?: string | null;
  members: { fullName: string; college?: string; isLead?: boolean }[];
  nextMilestoneLabel?: string | null;
  nextMilestoneDate?: Date | null;
  baseUrl: string;
}

function formatPtDateTime(d: Date): string {
  return `${new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  }).format(d)} PT`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatSubmissionReceiptEmail(
  input: SubmissionReceiptEmailInput
): { subject: string; text: string; html: string } {
  const dashboardUrl = `${input.baseUrl}/${input.tenantSlug}/dashboard`;
  const submittedLabel = formatPtDateTime(input.submittedAt);
  const slideLabel =
    input.slideCount !== null
      ? `${input.slideCount} / ${input.maxSlides} slides${
          input.deckFilename ? ` (${input.deckFilename})` : ""
        }`
      : "PDF attached";

  const memberLines =
    input.members.length > 0
      ? input.members.map(
          (m) =>
            `${m.fullName}${m.isLead ? " (Lead)" : ""}${
              m.college ? ` — ${m.college}` : ""
            }`
        )
      : [input.recipientName];

  const milestoneLine =
    input.nextMilestoneDate && input.nextMilestoneLabel
      ? `${input.nextMilestoneLabel}: ${formatPtDateTime(input.nextMilestoneDate)}`
      : null;

  const subject = `Application received: ${input.businessName} (${input.tenantShortName} ${input.cycleYear})`;

  const textParts = [
    `Hi ${input.recipientName},`,
    "",
    `We received your application for "${input.businessName}" in the ${input.cycleYear} ${input.tenantName}.`,
    "",
    `Reference ID: ${input.applicationId}`,
    `Submitted: ${submittedLabel}`,
    `Pitch Deck: ${slideLabel}`,
    `Team Members:\n${memberLines.map((l) => `  - ${l}`).join("\n")}`,
    ...(milestoneLine ? [`Next Milestone: ${milestoneLine}`] : []),
    "",
    `Track your application status or make edits before the deadline:`,
    dashboardUrl,
    "",
  ];

  const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0e1d2c">
    <h2 style="color:#1a3a6c;margin-top:0">Application Received</h2>
    <p>Hi ${escapeHtml(input.recipientName)},</p>
    <p>We received your application for <strong>${escapeHtml(input.businessName)}</strong> in the ${input.cycleYear} ${escapeHtml(input.tenantName)}.</p>
    <table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:14px;background:#f3f1ea;border:1px solid #d5dbe4">
      <tr><td style="padding:8px 12px;font-weight:bold;color:#1a3a6c">Reference ID</td><td style="padding:8px 12px;font-family:monospace">${escapeHtml(input.applicationId)}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:bold;color:#1a3a6c">Submitted</td><td style="padding:8px 12px">${escapeHtml(submittedLabel)}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:bold;color:#1a3a6c">Pitch Deck</td><td style="padding:8px 12px">${escapeHtml(slideLabel)}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:bold;color:#1a3a6c;vertical-align:top">Team</td><td style="padding:8px 12px">${memberLines.map((l) => escapeHtml(l)).join("<br/>")}</td></tr>
      ${
        milestoneLine
          ? `<tr><td style="padding:8px 12px;font-weight:bold;color:#1a3a6c">Next Milestone</td><td style="padding:8px 12px">${escapeHtml(milestoneLine)}</td></tr>`
          : ""
      }
    </table>
    <p style="margin:22px 0"><a href="${escapeHtml(dashboardUrl)}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">View Applicant Dashboard →</a></p>
  </div>`;

  return { subject, text: textParts.join("\n"), html };
}
