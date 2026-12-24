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

export async function sendSms(params: SendSmsParams): Promise<{
  ok: boolean;
  provider: "twilio" | "console";
  error?: string;
}> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;

  if (sid && authToken && from) {
    try {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
        sid
      )}/Messages.json`;
      const body = new URLSearchParams({
        To: params.to,
        From: from,
        Body: params.body,
      });
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${authToken}`).toString(
            "base64"
          )}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      if (!res.ok) {
        const errText = await res.text();
        await writeLog({
          tenantId: params.tenantId ?? null,
          channel: "sms",
          provider: "twilio",
          recipient: params.to,
          subject: "SMS OTP",
          body: params.body,
          status: "failed",
          errorMessage: errText.slice(0, 500),
        });
        return {
          ok: false,
          provider: "twilio",
          error: `Twilio error (${res.status})`,
        };
      }

      await writeLog({
        tenantId: params.tenantId ?? null,
        channel: "sms",
        provider: "twilio",
        recipient: params.to,
        subject: "SMS OTP",
        body: "[Redacted SMS sent via Twilio]",
        status: "sent",
      });
      return { ok: true, provider: "twilio" };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown SMS error";
      await writeLog({
        tenantId: params.tenantId ?? null,
        channel: "sms",
        provider: "twilio",
        recipient: params.to,
        subject: "SMS OTP",
        body: params.body,
        status: "failed",
        errorMessage: message,
      });
      return { ok: false, provider: "twilio", error: message };
    }
  }

  // No text service, as above: the code is shown only on a developer's machine.
  if (isLocal()) {
    console.log(`\n[DEV SMS] To: ${params.to}\n${params.body}\n`);
  } else {
    console.error("[sms] Not sent: the TWILIO_ settings are missing.");
  }
  await writeLog({
    tenantId: params.tenantId ?? null,
    channel: "sms",
    provider: "console",
    recipient: params.to,
    subject: "SMS OTP (dev)",
    body: params.body,
    status: "logged",
  });
  return { ok: true, provider: "console" };
}
