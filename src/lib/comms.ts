import { Resend } from "resend";
import { db } from "@/db";
import { communicationLogs } from "@/db/schema";
import { newId } from "@/lib/id";

interface SendEmailParams {
  tenantId?: string | null;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export async function sendEmail(params: SendEmailParams): Promise<{
  ok: boolean;
  provider: "resend" | "console";
  error?: string;
}> {
  const apiKey = process.env.RESEND_API_KEY;
  const from =
    process.env.RESEND_FROM_EMAIL ||
    "4CD Pitch Competition <noreply@4cdpitch.com>";

  if (apiKey) {
    try {
      const resend = new Resend(apiKey);
      const result = await resend.emails.send({
        from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
      });

      if (result.error) {
        await db.insert(communicationLogs).values({
          id: newId("msg"),
          tenantId: params.tenantId ?? null,
          channel: "email",
          provider: "resend",
          recipient: params.to,
          subject: params.subject,
          body: params.text,
          status: "failed",
          errorMessage: result.error.message,
        });
        return { ok: false, provider: "resend", error: result.error.message };
      }

      await db.insert(communicationLogs).values({
        id: newId("msg"),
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
      await db.insert(communicationLogs).values({
        id: newId("msg"),
        tenantId: params.tenantId ?? null,
        channel: "email",
        provider: "resend",
        recipient: params.to,
        subject: params.subject,
        body: params.text,
        status: "failed",
        errorMessage: message,
      });
      return { ok: false, provider: "resend", error: message };
    }
  }

  // Local / unconfigured fallback: log clearly to stdout + communication_logs
  console.log(
    `\n[DEV EMAIL] To: ${params.to}\nSubject: ${params.subject}\n${params.text}\n`
  );
  await db.insert(communicationLogs).values({
    id: newId("msg"),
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
        await db.insert(communicationLogs).values({
          id: newId("sms"),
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

      await db.insert(communicationLogs).values({
        id: newId("sms"),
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
      await db.insert(communicationLogs).values({
        id: newId("sms"),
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

  // Local / unconfigured fallback
  console.log(`\n[DEV SMS] To: ${params.to}\n${params.body}\n`);
  await db.insert(communicationLogs).values({
    id: newId("sms"),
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
