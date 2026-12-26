import { Resend } from "resend";
import { db } from "@/db";
import { communicationLogs } from "@/db/schema";
import { newId } from "@/lib/id";
import { isLocal } from "@/lib/local";
import type { Html } from "@/lib/domain/email-html";
import { redactLinks } from "@/lib/domain/message-log";

/** The only way to write to communication_logs. Stored text never keeps a live link. */
async function writeLog(
  row: Omit<typeof communicationLogs.$inferInsert, "id">
): Promise<void> {
  await db.insert(communicationLogs).values({
    ...row,
    id: newId(row.channel === "sms" ? "sms" : "msg"),
    subject: row.subject ? redactLinks(row.subject) : row.subject,
    body: redactLinks(row.body),
    errorMessage: row.errorMessage ? redactLinks(row.errorMessage) : null,
  });
}

interface SendEmailParams {
  tenantId?: string | null;
  to: string;
  subject: string;
  html: Html;
  text: string;
  /** The provider delivers only one email per key, however often it is asked. */
  idempotencyKey?: string;
}

/** Errors after which the provider may still have accepted the email. */
const UNCLEAR_ERRORS = new Set<string>([
  "application_error",
  "internal_server_error",
  "concurrent_idempotent_requests",
]);

export async function sendEmail(params: SendEmailParams): Promise<{
  ok: boolean;
  provider: "resend" | "console";
  error?: string;
  /** Set on errors after which the email may still arrive. */
  mayHaveArrived?: boolean;
}> {
  const apiKey = process.env.RESEND_API_KEY;
  const from =
    process.env.RESEND_FROM_EMAIL ||
    "4CD Pitch Competition <noreply@4cdpitch.com>";

  if (apiKey) {
    try {
      const resend = new Resend(apiKey);
      const result = await resend.emails.send(
        {
          from,
          to: params.to,
          subject: params.subject,
          html: params.html.toString(),
          text: params.text,
        },
        params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
      );

      if (result.error) {
        await writeLog({
          tenantId: params.tenantId ?? null,
          channel: "email",
          provider: "resend",
          recipient: params.to,
          subject: params.subject,
          body: params.text,
          status: "failed",
          errorMessage: result.error.message,
        });
        return {
          ok: false,
          provider: "resend",
          error: result.error.message,
          mayHaveArrived: UNCLEAR_ERRORS.has(result.error.name),
        };
      }

      await writeLog({
        tenantId: params.tenantId ?? null,
        channel: "email",
        provider: "resend",
        recipient: params.to,
        subject: params.subject,
        body: params.text,
        status: "sent",
      });
      return { ok: true, provider: "resend" };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown email error";
      await writeLog({
        tenantId: params.tenantId ?? null,
        channel: "email",
        provider: "resend",
        recipient: params.to,
        subject: params.subject,
        body: params.text,
        status: "failed",
        errorMessage: message,
      });
      return { ok: false, provider: "resend", error: message, mayHaveArrived: true };
    }
  }

  // No email service. On a developer's machine the links are copied from the console. A
  // deployment's log is read by others, so it never gets the message.
  if (isLocal()) {
    console.log(
      `\n[DEV EMAIL] To: ${params.to}\nSubject: ${params.subject}\n${params.text}\n`
    );
  } else {
    console.error("[email] Not sent: RESEND_API_KEY is not set.");
  }
  await writeLog({
    tenantId: params.tenantId ?? null,
    channel: "email",
    provider: "console",
    recipient: params.to,
    subject: params.subject,
    body: params.text,
    status: "logged",
  });
  return { ok: true, provider: "console" };
}

interface SendSmsParams {
  tenantId?: string | null;
  to: string; // E.164
  body: string;
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER
  );
}

/** Kept in the message log instead of a text. School admins read that log, and texts hold codes. */
const TEXT_NOT_KEPT = "[Text not kept: it contained a code]";
const TWILIO_TIMEOUT_MS = 10_000;

/** What Twilio's refusal may leave in the log. Its message can repeat our text, so only numbers. */
async function describeRefusal(res: Response): Promise<string> {
  const answer = (await res.json().catch(() => null)) as { code?: unknown } | null;
  const code = answer?.code;
  // Twilio's own error codes have five digits.
  const known = typeof code === "number" && Number.isInteger(code) && code >= 10_000 && code <= 99_999;
  return `Twilio answered ${res.status}${known ? ` with error ${code}` : ""}.`;
}

export type SmsResult =
  | { ok: true; provider: "twilio" | "console" }
  /** `mayHaveArrived` is set when Twilio may have sent the text after all. */
  | { ok: false; mayHaveArrived: boolean };

export async function sendSms(params: SendSmsParams): Promise<SmsResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const log = (
    provider: "twilio" | "console",
    status: "sent" | "logged" | "failed",
    errorMessage: string | null = null
  ) =>
    writeLog({
      tenantId: params.tenantId ?? null,
      channel: "sms",
      provider,
      recipient: params.to,
      subject: provider === "console" ? "SMS OTP (dev)" : "SMS OTP",
      body: TEXT_NOT_KEPT,
      status,
      errorMessage,
    });

  if (sid && authToken && from) {
    let res: Response;
    try {
      res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${authToken}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            To: params.to,
            From: from,
            Body: params.body,
          }).toString(),
          signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
        }
      );
    } catch {
      await log("twilio", "failed", "No answer from Twilio. The text may have been sent.");
      return { ok: false, mayHaveArrived: true };
    }
    if (!res.ok) {
      await log("twilio", "failed", await describeRefusal(res));
      return { ok: false, mayHaveArrived: res.status >= 500 };
    }
    await log("twilio", "sent");
    return { ok: true, provider: "twilio" };
  }

  // No text service, as above: the code is shown only on a developer's machine.
  if (isLocal()) {
    console.log(`\n[DEV SMS] To: ${params.to}\n${params.body}\n`);
    await log("console", "logged");
    return { ok: true, provider: "console" };
  }
  console.error("[sms] Not sent: the TWILIO_ settings are missing.");
  await log("twilio", "failed", "Not sent: the TWILIO_ settings are missing.");
  return { ok: false, mayHaveArrived: false };
}
