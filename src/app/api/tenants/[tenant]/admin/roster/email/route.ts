import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { cycleRoles } from "@/db/schema";
import { whileSchoolAdmin } from "@/lib/access";
import { emailState, startEmail } from "@/lib/domain/email-record";
import { newId } from "@/lib/id";
import { forViewer, needsNewInvite, sendInviteEmail } from "@/lib/invite-email";
import { readJson } from "@/lib/request-body";
import {
  getActiveCycleForTenant,
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";

export const runtime = "nodejs";

const bodySchema = z.object({
  id: z.string().min(1),
  /** Send even though the last try may have arrived. */
  evenIfUnknown: z.boolean().optional().default(false),
});

const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code ? { code } : {}) }, { status });

/** Sends an invite's email again if it did not go out. The invite and its link stay as they are. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return refuse(401, "Unauthorized");

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return refuse(404, "Tenant not found");

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return refuse(400, "No active cycle.");

  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle.id);
  if (!roles.isAdmin) return refuse(403, "Forbidden");

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return refuse(400, "Invalid request.");
  const { id, evenIfUnknown } = parsed.data;

  const target = and(
    eq(cycleRoles.id, id),
    eq(cycleRoles.tenantId, tenant.id),
    eq(cycleRoles.cycleId, cycle.id)
  );
  const scope = { tenantId: tenant.id, cycleId: cycle.id };
  const result = await whileSchoolAdmin(caller, scope, { target }, async (tx) => {
    const [entry] = await tx.select().from(cycleRoles).where(target);
    if (!entry) return refuse(404, "Roster entry not found");
    const who = entry.invitedEmail;
    if (!entry.isActive) {
      return refuse(409, `The invite to ${who} is not active. Reactivate it first.`);
    }
    if (needsNewInvite(entry)) {
      return refuse(409, `This older invite no longer works. Invite ${who} again.`);
    }
    if (!entry.inviteEmail) return refuse(409, `There is no unsent email for ${who}.`);
    const state = emailState(entry.inviteEmail);
    if (state === "sent") {
      return refuse(409, `The email to ${who} was already sent.`, "EMAIL_ALREADY_SENT");
    }
    if (state === "sending") {
      return refuse(409, `The email to ${who} is being sent now.`, "EMAIL_SENDING");
    }
    if (state === "unknown" && !evenIfUnknown) {
      return refuse(
        409,
        `The email to ${who} may already have arrived. Ask them before sending it again.`,
        "EMAIL_UNCONFIRMED"
      );
    }
    const [updated] = await tx
      .update(cycleRoles)
      .set({ inviteEmail: startEmail(newId, entry.inviteEmail) })
      .where(target)
      .returning();
    return updated;
  });
  if (result instanceof NextResponse) return result;

  const email = await sendInviteEmail(result, tenant, cycle);
  return NextResponse.json({ member: forViewer(result, caller.user.id), email });
}
