import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { phoneVerifications, user as userTable } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import { readJson } from "@/lib/request-body";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import { getCaller } from "@/lib/session";
import type { Tx } from "@/lib/tenant-admins";
import {
  CODE_NOT_SENT,
  normalizePhoneToE164,
  verifyOtpHash,
  OTP_MAX_ATTEMPTS,
} from "@/lib/domain/phone";

export const runtime = "nodejs";

const bodySchema = z.object({
  phoneNumber: z.string().min(7).max(32),
  code: z.string().regex(/^\d{6}$/, "Code must be 6 digits"),
});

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
      { error: "Enter the 6-digit code sent to your phone." },
      { status: 400 }
    );
  }

  const e164 = normalizePhoneToE164(parsed.phoneNumber);
  if (!e164) {
    return NextResponse.json(
      { error: "Invalid phone number format." },
      { status: 400 }
    );
  }

  const verify = async (tx: Tx) => {
    const [record] = await tx
      .select()
      .from(phoneVerifications)
      .where(
        and(
          eq(phoneVerifications.userId, user.id),
          eq(phoneVerifications.phoneNumber, e164),
          ne(phoneVerifications.codeHash, CODE_NOT_SENT),
          isNull(phoneVerifications.consumedAt)
        )
      )
      .orderBy(desc(phoneVerifications.createdAt))
      .limit(1);

    if (!record) {
      return NextResponse.json(
        { error: "No active verification code found. Please request a new code." },
        { status: 400 }
      );
    }

    if (record.expiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { error: "This code has expired. Please request a new code." },
        { status: 400 }
      );
    }

    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      return NextResponse.json(
        { error: "Too many incorrect attempts. Please request a new code." },
        { status: 429 }
      );
    }

    const valid = verifyOtpHash(user.id, e164, parsed.code, record.codeHash);
    if (!valid) {
      await tx
        .update(phoneVerifications)
        .set({ attempts: record.attempts + 1 })
        .where(eq(phoneVerifications.id, record.id));
      const remaining = Math.max(0, OTP_MAX_ATTEMPTS - (record.attempts + 1));
      return NextResponse.json(
        {
          error:
            remaining > 0
              ? `Incorrect code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
              : "Too many incorrect attempts. Please request a new code.",
        },
        { status: 400 }
      );
    }

    const now = new Date();
    await tx
      .update(phoneVerifications)
      .set({ consumedAt: now })
      .where(eq(phoneVerifications.id, record.id));

    await tx
      .update(userTable)
      .set({
        phoneNumber: e164,
        phoneNumberVerified: true,
        phoneVerifiedAt: now,
        updatedAt: now,
      })
      .where(eq(userTable.id, user.id));

    return NextResponse.json({
      ok: true,
      phoneNumber: e164,
      phoneNumberVerified: true,
      phoneVerifiedAt: now.toISOString(),
    });
  };
  return whileSignedIn(caller, verify, "own account");
}
