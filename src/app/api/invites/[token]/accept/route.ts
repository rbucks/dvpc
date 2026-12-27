import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles, tenants } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import { getCaller, normalEmail } from "@/lib/session";
import { grantTenantAdmin } from "@/lib/tenant-admins";

export const runtime = "nodejs";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const caller = await getCaller();
  if (!caller) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const { user } = caller;

  if (!user.emailVerified) {
    return NextResponse.json(
      {
        error: "Please verify your email address before accepting this invite.",
        code: "EMAIL_VERIFICATION_REQUIRED",
      },
      { status: 403 }
    );
  }

  const { token } = await context.params;
  const result = await whileSignedIn(caller, async (tx, current) => {
    const [invite] = await tx
      .select()
      .from(cycleRoles)
      .where(eq(cycleRoles.inviteToken, token))
      .limit(1)
      .for("update");

    if (!invite) {
      return {
        error: "This invite link is invalid or has already been removed.",
        status: 404,
      };
    }
    // Only an organizer can turn access back on, with Reactivate or a new invite.
    if (!invite.isActive) {
      return {
        error: "This invite is no longer active. Contact your organizer.",
        status: 410,
      };
    }
    if (invite.userId && invite.userId !== user.id) {
      return {
        error: "This invite was already accepted by another account.",
        status: 409,
      };
    }
    // Opening an accepted invite again changes nothing, so it cannot restore access.
    if (invite.userId) return { invite };
    if (invite.role === "admin") {
      if (!invite.invitedBy) {
        return {
          error: "This invite is out of date. Ask your organizer to invite you again.",
          status: 410,
        };
      }
      // Admin access goes only to the person invited, not to whoever has the link.
      if (!current.emailVerified || normalEmail(current.email) !== normalEmail(invite.invitedEmail)) {
        return {
          error:
            "This admin invite was sent to a different email address. Sign in with that address, or ask your organizer to invite this one.",
          status: 403,
        };
      }
    }

    const [accepted] = await tx
      .update(cycleRoles)
      .set({ userId: user.id, acceptedAt: new Date(), inviteEmail: null })
      .where(eq(cycleRoles.id, invite.id))
      .returning();
    await grantTenantAdmin(tx, accepted);
    return { invite: accepted };
  });

  if (result instanceof NextResponse) return result;
  if (!result.invite) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const { invite } = result;

  const [tenant] = await db
    .select({ slug: tenants.slug })
    .from(tenants)
    .where(eq(tenants.id, invite.tenantId))
    .limit(1);

  const destination =
    invite.role === "screener"
      ? `/${tenant?.slug ?? "4cd"}/screen`
      : invite.role === "judge"
      ? `/${tenant?.slug ?? "4cd"}/judge`
      : `/${tenant?.slug ?? "4cd"}/admin`;

  return NextResponse.json({ ok: true, role: invite.role, destination });
}
