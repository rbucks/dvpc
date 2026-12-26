import { createHash } from "crypto";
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

/**
 * The key for one email. The provider rejects a key it has seen with other text, so an email
 * that has changed since the last try, such as a new alternate number, needs its own.
 */
export function deliveryKey(
  key: string,
  message: Pick<SendEmailParams, "to" | "subject" | "text" | "html">
): string {
  const text = createHash("sha256").update(JSON.stringify(message)).digest("hex");
  return `${key}-${text.slice(0, 16)}`;
}

/** Well under the auth route's `maxDuration`, so there is time left to record the result. */
export const EMAIL_TIMEOUT_MS = 40_000;

/** Rejects if the provider takes too long. The email may still go out. */
async function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Email timeout")), EMAIL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([answer, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** False on a deployed site without the email settings, where no email can go out. */
export function canSendEmail(): boolean {
  return Boolean(process.env.RESEND_API_KEY) || isLocal();
}

/**
 * What the provider's refusal may leave in the log: the name of the error. Its message can
 * repeat our text, which may hold a link.
 */
function describeEmailRefusal(name: unknown): string {
  const known = typeof name === "string" && /^[a-z_]{1,40}$/i.test(name);
  return `Resend refused the email${known ? ` (${name})` : ""}.`;
}

export type EmailResult =
  | { ok: true }
  /** `mayHaveArrived` is set when the email may have gone out after all. */
  | { ok: false; mayHaveArrived: boolean };

/** Never throws: the action an email belongs to is already saved. */
export async function sendEmail(params: SendEmailParams): Promise<EmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from =
    process.env.RESEND_FROM_EMAIL ||
    "4CD Pitch Competition <noreply@4cdpitch.com>";
  const log = async (
    provider: "resend" | "console",
    status: "sent" | "logged" | "failed",
    errorMessage: string | null = null
  ) => {
    if (errorMessage) console.error(`[email] ${errorMessage}`);
    try {
      await writeLog({
        tenantId: params.tenantId ?? null,
        channel: "email",
        provider,
        recipient: params.to,
        subject: params.subject,
        body: params.text,
        status,
        errorMessage,
      });
    } catch {
      // The database's error repeats the email, which may hold a link, so it isn't printed.
      console.error("[email] An email could not be added to the message log.");
    }
  };

  if (apiKey) {
    let error: { name?: unknown } | null;
    try {
      const resend = new Resend(apiKey);
      ({ error } = await inTime(
        resend.emails.send(
          {
            from,
            to: params.to,
            subject: params.subject,
            html: params.html.toString(),
            text: params.text,
          },
          params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
        )
      ));
    } catch {
      await log("resend", "failed", "No answer from Resend. The email may have been sent.");
      return { ok: false, mayHaveArrived: true };
    }
    if (error) {
      await log("resend", "failed", describeEmailRefusal(error.name));
      return { ok: false, mayHaveArrived: UNCLEAR_ERRORS.has(String(error.name)) };
    }
    await log("resend", "sent");
    return { ok: true };
  }

  // No email service. On a developer's machine the links are copied from the console.
  if (isLocal()) {
    console.log(
      `\n[DEV EMAIL] To: ${params.to}\nSubject: ${params.subject}\n${params.text}\n`
    );
    await log("console", "logged");
    return { ok: true };
  }
  await log("resend", "failed", "Not sent: the RESEND_API_KEY setting is missing.");
  return { ok: false, mayHaveArrived: false };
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
