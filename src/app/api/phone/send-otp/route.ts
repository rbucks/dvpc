import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { phoneVerifications, tenants } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import { readJson } from "@/lib/request-body";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import { getCaller } from "@/lib/session";
import {
  normalizePhoneToE164,
  generateOtpCode,
  hashOtpCode,
  formatOtpSmsBody,
  CODE_NOT_SENT,
  OTP_EXPIRY_MINUTES,
  OTP_RESEND_COOLDOWN_SECONDS,
} from "@/lib/domain/phone";
import { isTwilioConfigured, sendSms } from "@/lib/comms";
import { newId } from "@/lib/id";
import { isLocal } from "@/lib/local";

export const runtime = "nodejs";

const bodySchema = z.object({
  phoneNumber: z.string().min(7).max(32),
  tenantId: z.string().optional(),
  tenantSlug: z.string().optional(),
});

/** Seconds left of the wait that started then. */
const secondsToWait = (since: number) =>
  Math.max(0, Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - (Date.now() - since) / 1000));

export async function POST(req: NextRequest) {
  if (!PHONE_CODES_ON) {
    return NextResponse.json({ error: "Phone numbers are not confirmed with codes." }, { status: 410 });
  }
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const { user } = caller;

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(body);
  } catch {
    return NextResponse.json(
      { error: "Please enter a valid mobile phone number." },
      { status: 400 }
    );
  }

  const e164 = normalizePhoneToE164(parsed.phoneNumber);
  if (!e164) {
    return NextResponse.json(
      {
        error:
          "Enter a valid US mobile number (10 digits) or international number starting with +.",
      },
      { status: 400 }
    );
  }

  const code = generateOtpCode();
  const codeId = newId("otp");
  const startedAt = Date.now();

  const refused = await whileSignedIn(
    caller,
    async (tx) => {
      // Checked while the account is held, so several requests at once send one text. A
      // text that failed counts too, or failing would be a way around the wait.
      const [recent] = await tx
        .select()
        .from(phoneVerifications)
        .where(eq(phoneVerifications.userId, user.id))
        .orderBy(desc(phoneVerifications.createdAt))
        .limit(1);
      const waitSec = recent && !recent.consumedAt ? secondsToWait(recent.createdAt.getTime()) : 0;
      if (waitSec > 0) {
        return NextResponse.json(
          {
            error: `Please wait ${waitSec} seconds before requesting another code.`,
            retryAfterSeconds: waitSec,
          },
          { status: 429 }
        );
      }

      await tx.insert(phoneVerifications).values({
        id: codeId,
        userId: user.id,
        phoneNumber: e164,
        codeHash: hashOtpCode(user.id, e164, code),
        attempts: 0,
        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
      });
      return null;
    },
    "own account"
  );
  if (refused) return refused;

  // Resolve tenant context so SMS logs stay strictly scoped to the tenant
  let resolvedTenant: { id: string; name: string; shortName: string } | null =
    null;
  if (parsed.tenantId) {
    const [row] = await db
      .select({ id: tenants.id, name: tenants.name, shortName: tenants.shortName })
      .from(tenants)
      .where(eq(tenants.id, parsed.tenantId))
      .limit(1);
    resolvedTenant = row ?? null;
  } else if (parsed.tenantSlug) {
    const [row] = await db
      .select({ id: tenants.id, name: tenants.name, shortName: tenants.shortName })
      .from(tenants)
      .where(eq(tenants.slug, parsed.tenantSlug.toLowerCase().trim()))
      .limit(1);
    resolvedTenant = row ?? null;
  }

  const smsResult = await sendSms({
    tenantId: resolvedTenant?.id ?? null,
    to: e164,
    body: formatOtpSmsBody(resolvedTenant?.name, code, OTP_EXPIRY_MINUTES),
  });

  if (!smsResult.ok) {
    const { mayHaveArrived } = smsResult;
    if (!mayHaveArrived) {
      // Nobody has this code. Without it, an earlier one that did arrive works again, with
      // the tries it had left. The row stays, because the wait is counted from it.
      await db
        .update(phoneVerifications)
        .set({ codeHash: CODE_NOT_SENT })
        .where(eq(phoneVerifications.id, codeId));
    }
    return NextResponse.json(
      {
        error: mayHaveArrived
          ? "We could not confirm that the code was sent. If a text arrives, enter its code. If not, ask for a new code in a minute, or contact the organizers if it keeps failing."
          : "We could not send the code. Please try again in a minute, or contact the organizers if it keeps failing.",
        phoneNumber: e164,
        mayHaveArrived,
        retryAfterSeconds: secondsToWait(startedAt),
      },
      { status: 502 }
    );
  }

  const exposeDevCode = isLocal() && !isTwilioConfigured();

  return NextResponse.json({
    ok: true,
    phoneNumber: e164,
    expiresInMinutes: OTP_EXPIRY_MINUTES,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    provider: smsResult.provider,
    ...(exposeDevCode ? { devCode: code } : {}),
  });
}
