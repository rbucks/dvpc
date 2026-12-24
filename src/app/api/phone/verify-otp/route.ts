import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { phoneVerifications, user as userTable } from "@/db/schema";
import { whileSignedIn } from "@/lib/phone-lock";
import { getCurrentUser, getServerSession } from "@/lib/session";
import {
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

  const response = await whileSignedIn(current.session, async (tx) => {
    const [record] = await tx
      .select()
      .from(phoneVerifications)
      .where(
        and(
          eq(phoneVerifications.userId, user.id),
          eq(phoneVerifications.phoneNumber, e164),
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
  });

  return (
    response ??
    NextResponse.json({ error: "Please sign in first." }, { status: 401 })
  );
}
