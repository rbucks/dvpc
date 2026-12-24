import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles, tenantMemberships, tenants } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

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
  const [invite] = await db
    .select()
    .from(cycleRoles)
    .where(eq(cycleRoles.inviteToken, token))
    .limit(1);

  if (!invite) {
    return NextResponse.json(
      { error: "This invite link is invalid or has already been removed." },
      { status: 404 }
    );
  }

  if (invite.userId && invite.userId !== user.id) {
    return NextResponse.json(
      { error: "This invite was already accepted by another account." },
      { status: 409 }
    );
  }

  await db
    .update(cycleRoles)
    .set({
      userId: user.id,
      acceptedAt: new Date(),
      isActive: true,
    })
    .where(eq(cycleRoles.id, invite.id));

  if (invite.role === "admin") {
    await db
      .insert(tenantMemberships)
      .values({
        id: newId("tm"),
        tenantId: invite.tenantId,
        userId: user.id,
        role: "tenant_admin",
      })
      .onConflictDoNothing();
  }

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
