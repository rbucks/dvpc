import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles, judgeScores, user as userTable } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileSchoolAdmin } from "@/lib/access";
import { newId, newToken } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import { sendEmail } from "@/lib/comms";
import { html, oneLine, typed } from "@/lib/domain/email-html";
import { sameJudge } from "@/lib/domain/judging";
import {
  adminsInvitedBy,
  cancelInvitesSentBy,
  grantTenantAdmin,
  listInvitesSentBy,
  pendingInvitesSentBy,
  revokeTenantAdmin,
  type Tx,
} from "@/lib/tenant-admins";
import { appUrl } from "@/lib/settings";

export const runtime = "nodejs";

/**
 * A roster entry as the organizer `viewerId` may see it. An invite link is shown only to
 * the person who sent it, so removing an admin has to cancel no other links.
 */
function forViewer(row: typeof cycleRoles.$inferSelect, viewerId: string) {
  const isAdminInvite = row.role === "admin" && !row.userId;
  return {
    ...row,
    inviteToken: row.invitedBy === viewerId ? row.inviteToken : null,
    /** Sent before the app recorded senders, so it no longer works. */
    needsNewInvite: isAdminInvite && !row.invitedBy,
  };
}

/** Keeps a judge's name with their scores, which still count after they are removed. */
async function keepJudgeName(tx: Tx, row: typeof cycleRoles.$inferSelect) {
  if (row.role !== "judge" || !row.userId) return;
  await tx
    .update(judgeScores)
    .set({ judgeName: row.displayName || row.invitedEmail })
    .where(and(eq(judgeScores.cycleId, row.cycleId), eq(judgeScores.judgeUserId, row.userId)));
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ roster: [] });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rows = await db
    .select({ entry: cycleRoles, senderName: userTable.name, senderEmail: userTable.email })
    .from(cycleRoles)
    .leftJoin(userTable, eq(userTable.id, cycleRoles.invitedBy))
    .where(
      and(eq(cycleRoles.tenantId, tenant.id), eq(cycleRoles.cycleId, cycle.id))
    );
  const judges = rows.map((r) => r.entry).filter((e) => e.role === "judge");
  const roster = await Promise.all(rows.map(async ({ entry, senderName, senderEmail }) => ({
    ...forViewer(entry, user.id),
    /** Set when this judge's account has another judge entry. They count once. */
    sameJudge: entry.role === "judge" ? sameJudge(entry, judges) : null,
    invitedByName: senderEmail && `${senderName} (${senderEmail})`,
    /** What removing or deactivating this admin would cancel, in every year. */
    pendingInvites: entry.role === "admin" ? await listInvitesSentBy(entry.id, tenant.id) : [],
  })));

  return NextResponse.json({ roster, cycleId: cycle.id });
}

const inviteSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(1).max(120).optional(),
  titleOrAffiliation: z.string().max(160).optional(),
  role: z.enum(["screener", "judge", "admin"]),
  isStandIn: z.boolean().optional().default(false),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ error: "No active cycle." }, { status: 400 });

  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof inviteSchema>;
  try {
    parsed = inviteSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid invite fields." }, { status: 400 });
  }

  const email = parsed.email.toLowerCase().trim();
  const inviteToken = newToken(20);
  const target = and(
    eq(cycleRoles.cycleId, cycle.id),
    eq(cycleRoles.invitedEmail, email),
    eq(cycleRoles.role, parsed.role)
  );
  const scope = { tenantId: tenant.id, cycleId: cycle.id };
  const created = await whileSchoolAdmin(caller, scope, { target }, async (tx) => {
    // An unverified account may belong to someone other than the invitee, so it is
    // not linked here. It is linked once that account verifies the address.
    const [existingUser] = await tx
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(and(eq(userTable.email, email), eq(userTable.emailVerified, true)))
      .limit(1);
    const [row] = await tx
      .insert(cycleRoles)
      .values({
        id: newId("cr"),
        tenantId: tenant.id,
        cycleId: cycle.id,
        userId: existingUser?.id ?? null,
        invitedEmail: email,
        displayName: oneLine(parsed.displayName ?? "") || existingUser?.name || email,
        titleOrAffiliation: parsed.titleOrAffiliation?.trim() || null,
        role: parsed.role,
        isActive: true,
        isStandIn: parsed.isStandIn,
        inviteToken,
        invitedBy: caller.user.id,
        acceptedAt: existingUser ? new Date() : null,
      })
      .onConflictDoUpdate({
        target: [cycleRoles.cycleId, cycleRoles.invitedEmail, cycleRoles.role],
        // Someone still active keeps the entry. Otherwise it goes back to the invited
        // address: whoever accepted the earlier link may have been a different person.
        set: {
          userId: sql`CASE WHEN ${cycleRoles.isActive} AND ${cycleRoles.userId} IS NOT NULL
            THEN ${cycleRoles.userId} ELSE excluded.user_id END`,
          acceptedAt: sql`CASE WHEN ${cycleRoles.isActive} AND ${cycleRoles.userId} IS NOT NULL
            THEN ${cycleRoles.acceptedAt} ELSE excluded.accepted_at END`,
          invitedBy: sql`CASE WHEN ${cycleRoles.isActive} AND ${cycleRoles.userId} IS NOT NULL
            THEN ${cycleRoles.invitedBy} ELSE excluded.invited_by END`,
          isActive: true,
          isStandIn: parsed.isStandIn,
          displayName: oneLine(parsed.displayName ?? "") || existingUser?.name || email,
          titleOrAffiliation: parsed.titleOrAffiliation?.trim() || null,
          inviteToken,
        },
      })
      .returning();
    // Someone who already has an account is an admin as soon as they are invited.
    await grantTenantAdmin(tx, row);
    return row;
  });
  if (created instanceof NextResponse) return created;

  const baseUrl = appUrl();
  const inviteUrl = `${baseUrl}/invite/${inviteToken}`;
  const roleLabel =
    parsed.role === "screener"
      ? "Screening Panelist"
      : parsed.role === "judge"
      ? "Live Final Judge"
      : "Organizer / Admin";

  const name = typed(created.displayName ?? email);
  const school = typed(tenant.name);
  await sendEmail({
    tenantId: tenant.id,
    to: email,
    subject: `You're invited as a ${roleLabel} — ${cycle.year} ${typed(tenant.shortName)}`,
    text: `Hello ${name},\n\nYou have been invited as a ${roleLabel} for the ${cycle.year} ${school}.\n\nAccept your invite here:\n${inviteUrl}\n`,
    html: html`<p>Hello ${name},</p><p>You have been invited as a <strong>${roleLabel}</strong> for the ${cycle.year} ${school}.</p><p><a href="${inviteUrl}">Accept Invite →</a></p>`,
  });

  return NextResponse.json({ member: forViewer(created, caller.user.id), inviteUrl }, { status: 201 });
}

const patchRosterSchema = z.object({
  id: z.string().min(1),
  isActive: z.boolean().optional(),
  isStandIn: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof patchRosterSchema>;
  try {
    parsed = patchRosterSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid update." }, { status: 400 });
  }

  const updates: Partial<typeof cycleRoles.$inferInsert> = {};
  if (parsed.isActive !== undefined) updates.isActive = parsed.isActive;
  if (parsed.isStandIn !== undefined) updates.isStandIn = parsed.isStandIn;

  const target = and(eq(cycleRoles.id, parsed.id), eq(cycleRoles.tenantId, tenant.id));
  const scope = { tenantId: tenant.id, cycleId: cycle?.id };
  const removes = parsed.isActive === false;
  const locked = removes ? or(target, pendingInvitesSentBy(parsed.id, tenant.id)) : target;
  const result = await whileSchoolAdmin(caller, scope, { target: locked }, async (tx) => {
    const cancelled = removes ? await cancelInvitesSentBy(tx, parsed.id, tenant.id) : [];
    const invitedAdmins = removes ? await adminsInvitedBy(tx, parsed.id, tenant.id) : [];
    const [row] = await tx
      .update(cycleRoles)
      .set(updates)
      .where(target)
      .returning();
    if (row && removes) {
      await revokeTenantAdmin(tx, row);
      await keepJudgeName(tx, row);
    }
    if (row && parsed.isActive === true) await grantTenantAdmin(tx, row);
    return { row, cancelled, invitedAdmins };
  });
  if (result instanceof NextResponse) return result;
  const { row: updated, cancelled, invitedAdmins } = result;
  if (!updated) {
    return NextResponse.json({ error: "Roster entry not found" }, { status: 404 });
  }

  return NextResponse.json({
    member: forViewer(updated, caller.user.id),
    cancelled,
    invitedAdmins,
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const target = and(eq(cycleRoles.id, id), eq(cycleRoles.tenantId, tenant.id));
  const scope = { tenantId: tenant.id, cycleId: cycle?.id };
  const locked = or(target, pendingInvitesSentBy(id, tenant.id));
  const result = await whileSchoolAdmin(caller, scope, { target: locked }, async (tx) => {
    const cancelled = await cancelInvitesSentBy(tx, id, tenant.id);
    const invitedAdmins = await adminsInvitedBy(tx, id, tenant.id);
    const [removed] = await tx.delete(cycleRoles).where(target).returning();
    if (removed) {
      await revokeTenantAdmin(tx, removed);
      await keepJudgeName(tx, removed);
    }
    return { cancelled, invitedAdmins };
  });
  if (result instanceof NextResponse) return result;
  return NextResponse.json({ ok: true, ...result });
}
