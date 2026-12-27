import type { EmailRecord } from "@/db/schema";

/** Longer than any request can run, so an email still marked "sending" was interrupted. */
const SENDING_LIMIT_MS = 15 * 60 * 1000;

/** Set on the answer to a sign-up whose verification email did not certainly go out. */
export const VERIFICATION_EMAIL_HEADER = "x-verification-email";

export type EmailState = EmailRecord["status"];

/** "unknown" means the reply was lost or the request stopped, so it may have arrived. */
export function emailState(email: EmailRecord, now: Date = new Date()): EmailState {
  if (email.status !== "sending") return email.status;
  return now.getTime() - Date.parse(email.at) > SENDING_LIMIT_MS ? "unknown" : "sending";
}

/** The state to save once `sendEmail` has answered. */
export function stateAfter(result: { ok: boolean; mayHaveArrived?: boolean }) {
  return result.ok ? "sent" : result.mayHaveArrived ? "unknown" : "failed";
}

/**
 * The record of an email that is about to be sent. It is saved before sending, so only one
 * request sends it. `attempt` ties the result to this send: a newer one is never overwritten.
 *
 * `key` is given to the email provider, which delivers only once per key. A resend keeps
 * it after a lost reply, which can hide a success, but not after a clear rejection.
 */
export function startEmail(newId: () => string, previous?: EmailRecord): EmailRecord {
  return {
    status: "sending",
    at: new Date().toISOString(),
    attempt: newId(),
    key: previous && previous.status !== "failed" ? previous.key : newId(),
  };
}
