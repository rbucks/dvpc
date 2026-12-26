import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles } from "@/db/schema";
import { deliveryKey, sendEmail } from "@/lib/comms";
import { html, typed } from "@/lib/domain/email-html";
import { emailState, stateAfter, type EmailState } from "@/lib/domain/email-record";
import { appUrl } from "@/lib/settings";
import type { CycleRow, TenantRow } from "@/lib/session";

type Entry = typeof cycleRoles.$inferSelect;

const ROLE_LABELS: Record<Entry["role"], string> = {
  screener: "Screening Panelist",
  judge: "Live Final Judge",
  admin: "Organizer / Admin",
};

/** An admin invite sent before the app recorded senders. It no longer works. */
export const needsNewInvite = (row: Entry) =>
  row.role === "admin" && !row.userId && !row.invitedBy;

/**
 * A roster entry as the organizer `viewerId` may see it. An invite link is shown only to
 * the person who sent it, so removing an admin has to cancel no other links.
 */
export function forViewer(row: Entry, viewerId: string) {
  const { inviteEmail, ...entry } = row;
  return {
    ...entry,
    inviteToken: row.invitedBy === viewerId ? row.inviteToken : null,
    needsNewInvite: needsNewInvite(row),
    /** The invite's last email, or null if none is recorded or the invite was accepted. */
    emailState: inviteEmail ? emailState(inviteEmail) : null,
  };
}

/**
 * Sends the email recorded on a saved invite and saves how it went. Returns null if there
 * was nothing left to send, because the invite was changed or removed after the save.
 */
export async function sendInviteEmail(
  entry: Entry,
  tenant: TenantRow,
  cycle: CycleRow
): Promise<EmailState | null> {
  const email = entry.inviteEmail;
  if (!email) return null;
  const thisAttempt = and(
    eq(cycleRoles.id, entry.id),
    eq(cycleRoles.isActive, true),
    sql`${cycleRoles.inviteEmail}->>'attempt' = ${email.attempt}`
  );
  const [current] = await db
    .select({ id: cycleRoles.id })
    .from(cycleRoles)
    .where(thisAttempt)
    .limit(1);
  if (!current) return null;

  const inviteUrl = `${appUrl()}/invite/${entry.inviteToken}`;
  const roleLabel = ROLE_LABELS[entry.role];
  const name = typed(entry.displayName ?? entry.invitedEmail);
  const school = typed(tenant.name);
  const message = {
    to: entry.invitedEmail,
    subject: `You're invited as a ${roleLabel} — ${cycle.year} ${typed(tenant.shortName)}`,
    text: `Hello ${name},\n\nYou have been invited as a ${roleLabel} for the ${cycle.year} ${school}.\n\nAccept your invite here:\n${inviteUrl}\n`,
    html: html`<p>Hello ${name},</p><p>You have been invited as a <strong>${roleLabel}</strong> for the ${cycle.year} ${school}.</p><p><a href="${inviteUrl}">Accept Invite →</a></p>`,
  };
  const status = stateAfter(
    await sendEmail({
      ...message,
      tenantId: tenant.id,
      idempotencyKey: deliveryKey(email.key, message),
    })
  );
  try {
    await db.update(cycleRoles).set({ inviteEmail: { ...email, status } }).where(thisAttempt);
  } catch {
    // The invite is saved and the email was tried, so don't report the request as failed.
    // The entry still says "sending", which later counts as not confirmed.
    console.error("[invites] The result of an invite email could not be saved.");
  }
  return status;
}
