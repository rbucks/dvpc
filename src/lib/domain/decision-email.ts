import type { ApplicationStatus, DecisionEmail, DecisionEmailKind } from "@/db/schema";
import { html, typed, type Html } from "./email-html";
import { emailState, startEmail, type EmailState } from "./email-record";

/** The status each email announces. */
const ANNOUNCES: Record<DecisionEmailKind, ApplicationStatus> = {
  finalist: "finalist",
  promoted: "finalist",
  alternate: "alternate",
  not_selected: "not_selected",
};

/** What happened to the email about a team's current status, or null if none was sent. */
export function decisionEmailState(
  app: { status: string; decisionEmail: DecisionEmail | null },
  now: Date = new Date()
): EmailState | null {
  const email = app.decisionEmail;
  if (!email || ANNOUNCES[email.kind] !== app.status) return null;
  return emailState(email, now);
}

export function startDecisionEmail(
  kind: DecisionEmailKind,
  newId: () => string,
  previous?: DecisionEmail
): DecisionEmail {
  return { kind, ...startEmail(newId, previous) };
}

export function decisionEmailContent(input: {
  kind: DecisionEmailKind;
  leadName: string;
  businessName: string;
  alternateOrder: number | null;
  year: number;
  tenantName: string;
  tenantShortName: string;
  dashboardUrl: string;
}): { subject: string; text: string; html: Html } {
  const { kind, dashboardUrl } = input;
  const leadName = typed(input.leadName);
  const businessName = typed(input.businessName);
  const tenantName = typed(input.tenantName);
  const tenantShortName = typed(input.tenantShortName);
  const year = String(input.year);
  switch (kind) {
    case "finalist":
      return {
        subject: `Congratulations! ${businessName} is a ${year} finalist`,
        text: `Hi ${leadName},\n\nCongratulations — "${businessName}" has been selected as a finalist for the ${year} ${tenantName}!\n\nPlease log in to confirm your participation, upload your final-draft deck, and add an optional 1-minute YouTube video:\n${dashboardUrl}\n`,
        html: html`<p>Hi ${leadName},</p><p>Congratulations — <strong>${businessName}</strong> has been selected as a finalist for the ${year} ${tenantName}!</p><p><a href="${dashboardUrl}">Confirm in your dashboard →</a></p>`,
      };
    case "promoted":
      return {
        subject: `You're in! ${businessName} has been promoted to ${year} Finalist`,
        text: `Hi ${leadName},\n\nGreat news — a finalist spot opened up, and "${businessName}" has been promoted from the alternate list to a ${year} ${tenantName} finalist!\n\nPlease log in promptly to confirm your attendance, upload your final-draft deck, and add an optional 1-minute YouTube video:\n${dashboardUrl}\n`,
        html: html`<p>Hi ${leadName},</p><p>Great news — a finalist spot opened up, and <strong>${businessName}</strong> has been promoted from the alternate list to a ${year} ${tenantName} finalist!</p><p><a href="${dashboardUrl}">Confirm your finalist spot now →</a></p>`,
      };
    case "alternate": {
      const order = input.alternateOrder ? ` (Alternate #${input.alternateOrder})` : "";
      return {
        subject: `${businessName} — ${year} Alternate Standby Status${order}`,
        text: `Hi ${leadName},\n\nThank you for applying to the ${year} ${tenantName}. "${businessName}" has been selected as an official standby alternate${order}.\n\nIf a finalist spot opens up before the live final, we will notify you right away so you can step onto the stage. You can view your status and any screener coaching feedback in your dashboard:\n${dashboardUrl}\n`,
        html: html`<p>Hi ${leadName},</p><p>Thank you for applying to the ${year} ${tenantName}. <strong>${businessName}</strong> has been selected as an official standby alternate<strong>${order}</strong>.</p><p>If a finalist spot opens up before the live final, we will notify you right away so you can step onto the stage.</p><p><a href="${dashboardUrl}">View status &amp; feedback in your dashboard →</a></p>`,
      };
    }
    case "not_selected":
      return {
        subject: `${year} ${tenantShortName} Screening Update — ${businessName}`,
        text: `Hi ${leadName},\n\nThank you for pitching "${businessName}" in the ${year} ${tenantName}. After Round 1 screening, your entry was not selected to advance to the live final this year.\n\nWe still invite you to attend the live final event, connect with founders and mentors, and review any screener coaching feedback posted in your applicant dashboard:\n${dashboardUrl}\n`,
        html: html`<p>Hi ${leadName},</p><p>Thank you for pitching <strong>${businessName}</strong> in the ${year} ${tenantName}. After Round 1 screening, your entry was not selected to advance to the live final this year.</p><p>We still invite you to attend the live final event and review any screener coaching feedback posted in your applicant dashboard.</p><p><a href="${dashboardUrl}">View your applicant dashboard →</a></p>`,
      };
  }
}
