import type { ApplicationStatus, DecisionEmail, DecisionEmailKind } from "@/db/schema";
import { html, typed, type Html } from "./email-html";

/** Longer than any request can run, so an email still marked "sending" was interrupted. */
const SENDING_LIMIT_MS = 15 * 60 * 1000;

/** The status each email announces. */
const ANNOUNCES: Record<DecisionEmailKind, ApplicationStatus> = {
  finalist: "finalist",
  promoted: "finalist",
  alternate: "alternate",
  not_selected: "not_selected",
};

export type DecisionEmailState = DecisionEmail["status"];

/**
 * What happened to the email about a team's current status, or null if none was sent.
 * "unknown" means the reply was lost or the request stopped, so it may have arrived.
 */
export function decisionEmailState(
  app: { status: string; decisionEmail: DecisionEmail | null },
  now: Date = new Date()
): DecisionEmailState | null {
  const email = app.decisionEmail;
  if (!email || ANNOUNCES[email.kind] !== app.status) return null;
  if (email.status !== "sending") return email.status;
  return now.getTime() - Date.parse(email.at) > SENDING_LIMIT_MS ? "unknown" : "sending";
}

/**
 * The record of an email that is about to be sent. It is saved before sending, so only one
 * request sends it. `attempt` ties the result to this send: a newer one is never overwritten.
 *
 * `key` is given to the email provider, which delivers only once per key. A resend keeps
 * it after a lost reply, which can hide a success, but not after a clear rejection.
 */
export function startDecisionEmail(
  kind: DecisionEmailKind,
  newId: () => string,
  previous?: DecisionEmail
): DecisionEmail {
  return {
    kind,
    status: "sending",
    at: new Date().toISOString(),
    attempt: newId(),
    key: previous && previous.status !== "failed" ? previous.key : newId(),
  };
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
