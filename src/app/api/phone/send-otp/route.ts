import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { phoneVerifications, tenants } from "@/db/schema";
import { whileSignedIn } from "@/lib/phone-lock";
import { getCurrentUser, getServerSession } from "@/lib/session";
import {
  normalizePhoneToE164,
  generateOtpCode,
  hashOtpCode,
  formatOtpSmsBody,
  OTP_EXPIRY_MINUTES,
  OTP_RESEND_COOLDOWN_SECONDS,
} from "@/lib/domain/phone";
import { isTwilioConfigured, sendSms } from "@/lib/comms";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

const bodySchema = z.object({
  phoneNumber: z.string().min(7).max(32),
  tenantId: z.string().optional(),
  tenantSlug: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  const current = await getServerSession();
  if (!user || current?.user.id !== user.id) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    const json = await req.json();
    parsed = bodySchema.parse(json);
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

  // Cooldown check
  const [recent] = await db
    .select()
    .from(phoneVerifications)
    .where(eq(phoneVerifications.userId, user.id))
    .orderBy(desc(phoneVerifications.createdAt))
    .limit(1);

  if (recent) {
    const elapsedSec = (Date.now() - recent.createdAt.getTime()) / 1000;
    if (elapsedSec < OTP_RESEND_COOLDOWN_SECONDS && !recent.consumedAt) {
      const waitSec = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSec);
      return NextResponse.json(
        {
          error: `Please wait ${waitSec} seconds before requesting another code.`,
          retryAfterSeconds: waitSec,
        },
        { status: 429 }
      );
    }
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode(user.id, e164, code);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

  const saved = await whileSignedIn(current.session, async (tx) => {
    await tx.insert(phoneVerifications).values({
      id: newId("otp"),
      userId: user.id,
      phoneNumber: e164,
      codeHash,
      attempts: 0,
      expiresAt,
    });
    return true;
  });
  if (!saved) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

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
    return NextResponse.json(
      { error: smsResult.error || "Unable to send verification SMS." },
      { status: 502 }
    );
  }

  const exposeDevCode =
    process.env.NODE_ENV !== "production" && !isTwilioConfigured();

  return NextResponse.json({
    ok: true,
    phoneNumber: e164,
    expiresInMinutes: OTP_EXPIRY_MINUTES,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    provider: smsResult.provider,
    ...(exposeDevCode ? { devCode: code } : {}),
  });
}
