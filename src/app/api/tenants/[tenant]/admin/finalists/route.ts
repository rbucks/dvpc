import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { applications, user as userTable } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplications } from "@/lib/application-lock";
import { readJson } from "@/lib/request-body";
import type { Tx } from "@/lib/tenant-admins";
import { sendEmail } from "@/lib/comms";

export const runtime = "nodejs";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_status"),
    applicationId: z.string().min(1),
    status: z.enum(["finalist", "alternate", "not_selected", "withdrawn", "under_review"]),
    alternateOrder: z.number().int().min(1).optional().nullable(),
    pitchOrder: z.number().int().min(1).optional().nullable(),
    notify: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal("promote_alternate"),
    withdrawnApplicationId: z.string().min(1).optional(),
    alternateApplicationId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal("set_pitch_order"),
    order: z.array(z.string().min(1)),
  }),
]);

type Application = typeof applications.$inferSelect;

/** Lower alternate numbers first, then the entry updated longest ago. */
function byAlternateOrder(a: Application, b: Application) {
  return (
    (a.alternateOrder ?? Infinity) - (b.alternateOrder ?? Infinity) ||
    a.updatedAt.getTime() - b.updatedAt.getTime()
  );
}

function withdrawnResponse(app: Application) {
  return NextResponse.json(
    {
      error: `"${app.businessName}" has withdrawn, so its status can't be changed. Nothing was saved and no email was sent.`,
      code: "APPLICATION_WITHDRAWN",
    },
    { status: 409 }
  );
}

/**
 * The lead to email about a saved status, or undefined if the entry no longer has that
 * status. A team can withdraw between the save and the email.
 */
async function leadToNotify(app: Application) {
  const [lead] = await db
    .select({ email: userTable.email, name: userTable.name })
    .from(applications)
    .innerJoin(userTable, eq(userTable.id, applications.leadUserId))
    .where(and(eq(applications.id, app.id), eq(applications.status, app.status)))
    .limit(1);
  return lead;
}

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

  let parsed: z.infer<typeof actionSchema>;
  try {
    parsed = actionSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid finalist action." }, { status: 400 });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const dashboardUrl = `${baseUrl}/${tenant.slug}/dashboard`;

  const asOrganizer = <T>(write: (tx: Tx) => Promise<T>) =>
    whileAllowed(
      caller,
      { tenantId: tenant.id, cycleId: cycle.id },
      (current) => current.isAdmin,
      write
    );

  if (parsed.action === "set_status") {
    const { applicationId, status, alternateOrder, pitchOrder } = parsed;
    const result = await asOrganizer(async (tx) => {
      const [app] = await lockApplications(
        tx,
        cycle.id,
        eq(applications.id, applicationId)
      );
      if (!app) {
        return NextResponse.json({ error: "Application not found" }, { status: 404 });
      }
      // Refuse every other status too: "not selected" would hide the withdrawal, and
      // the next click could then make the team a finalist.
      if (app.status === "withdrawn" && status !== "withdrawn") {
        return withdrawnResponse(app);
      }
      const [updated] = await tx
        .update(applications)
        .set({
          status,
          ...(alternateOrder !== undefined ? { alternateOrder } : {}),
          ...(pitchOrder !== undefined ? { pitchOrder } : {}),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, app.id))
        .returning();
      const changed =
        updated.status !== app.status ||
        (status === "alternate" && updated.alternateOrder !== app.alternateOrder);
      return { updated, changed };
    });
    if (result instanceof NextResponse) return result;
    const { updated, changed } = result;
    let emailed = false;

    if (
      parsed.notify &&
      changed &&
      (parsed.status === "finalist" ||
        parsed.status === "alternate" ||
        parsed.status === "not_selected")
    ) {
      const lead = await leadToNotify(updated);

      if (lead) {
        emailed = true;
        if (parsed.status === "finalist") {
          await sendEmail({
            tenantId: tenant.id,
            to: lead.email,
            subject: `Congratulations! ${updated.businessName} is a ${cycle.year} finalist`,
            text: `Hi ${lead.name},\n\nCongratulations — "${updated.businessName}" has been selected as a finalist for the ${cycle.year} ${tenant.name}!\n\nPlease log in to confirm your participation, upload your final-draft deck, and add an optional 1-minute YouTube video:\n${dashboardUrl}\n`,
            html: `<p>Hi ${lead.name},</p><p>Congratulations — <strong>${updated.businessName}</strong> has been selected as a finalist for the ${cycle.year} ${tenant.name}!</p><p><a href="${dashboardUrl}">Confirm in your dashboard →</a></p>`,
          });
        } else if (parsed.status === "alternate") {
          const orderNote = updated.alternateOrder
            ? ` (Alternate #${updated.alternateOrder})`
            : "";
          await sendEmail({
            tenantId: tenant.id,
            to: lead.email,
            subject: `${updated.businessName} — ${cycle.year} Alternate Standby Status${orderNote}`,
            text: `Hi ${lead.name},\n\nThank you for applying to the ${cycle.year} ${tenant.name}. "${updated.businessName}" has been selected as an official standby alternate${orderNote}.\n\nIf a finalist spot opens up before the live final, we will notify you right away so you can step onto the stage. You can view your status and any screener coaching feedback in your dashboard:\n${dashboardUrl}\n`,
            html: `<p>Hi ${lead.name},</p><p>Thank you for applying to the ${cycle.year} ${tenant.name}. <strong>${updated.businessName}</strong> has been selected as an official standby alternate<strong>${orderNote}</strong>.</p><p>If a finalist spot opens up before the live final, we will notify you right away so you can step onto the stage.</p><p><a href="${dashboardUrl}">View status &amp; feedback in your dashboard →</a></p>`,
          });
        } else if (parsed.status === "not_selected") {
          await sendEmail({
            tenantId: tenant.id,
            to: lead.email,
            subject: `${cycle.year} ${tenant.shortName} Screening Update — ${updated.businessName}`,
            text: `Hi ${lead.name},\n\nThank you for pitching "${updated.businessName}" in the ${cycle.year} ${tenant.name}. After Round 1 screening, your entry was not selected to advance to the live final this year.\n\nWe still invite you to attend the live final event, connect with founders and mentors, and review any screener coaching feedback posted in your applicant dashboard:\n${dashboardUrl}\n`,
            html: `<p>Hi ${lead.name},</p><p>Thank you for pitching <strong>${updated.businessName}</strong> in the ${cycle.year} ${tenant.name}. After Round 1 screening, your entry was not selected to advance to the live final this year.</p><p>We still invite you to attend the live final event and review any screener coaching feedback posted in your applicant dashboard.</p><p><a href="${dashboardUrl}">View your applicant dashboard →</a></p>`,
          });
        }
      }
    }

    return NextResponse.json({ ok: true, application: updated, emailed });
  }

  if (parsed.action === "promote_alternate") {
    const { withdrawnApplicationId, alternateApplicationId } = parsed;
    const result = await asOrganizer(async (tx) => {
      const ids = [withdrawnApplicationId, alternateApplicationId].filter(
        (id) => id !== undefined
      );
      const entries = await lockApplications(
        tx,
        cycle.id,
        or(
          inArray(applications.id, ids),
          alternateApplicationId ? undefined : eq(applications.status, "alternate")
        )
      );

      const alternate = alternateApplicationId
        ? entries.find((e) => e.id === alternateApplicationId)
        : entries
            .filter((e) => e.status === "alternate" && e.id !== withdrawnApplicationId)
            .sort(byAlternateOrder)[0];
      if (!alternate) {
        return alternateApplicationId
          ? NextResponse.json({ error: "Application not found" }, { status: 404 })
          : NextResponse.json(
              { error: "No alternates available to promote." },
              { status: 400 }
            );
      }
      if (alternate.status === "withdrawn" || alternate.id === withdrawnApplicationId) {
        return withdrawnResponse(alternate);
      }

      const now = new Date();
      if (withdrawnApplicationId) {
        await tx
          .update(applications)
          .set({ status: "withdrawn", finalistConfirmed: false, updatedAt: now })
          .where(
            and(
              eq(applications.id, withdrawnApplicationId),
              eq(applications.cycleId, cycle.id)
            )
          );
      }
      const [promoted] = await tx
        .update(applications)
        .set({ status: "finalist", updatedAt: now })
        .where(eq(applications.id, alternate.id))
        .returning();
      return { promoted, changed: alternate.status !== "finalist" };
    });
    if (result instanceof NextResponse) return result;
    const { promoted, changed } = result;
    let emailed = false;

    if (changed) {
      const lead = await leadToNotify(promoted);

      if (lead) {
        emailed = true;
        await sendEmail({
          tenantId: tenant.id,
          to: lead.email,
          subject: `You're in! ${promoted.businessName} has been promoted to ${cycle.year} Finalist`,
          text: `Hi ${lead.name},\n\nGreat news — a finalist spot opened up, and "${promoted.businessName}" has been promoted from the alternate list to a ${cycle.year} ${tenant.name} finalist!\n\nPlease log in promptly to confirm your attendance, upload your final-draft deck, and add an optional 1-minute YouTube video:\n${dashboardUrl}\n`,
          html: `<p>Hi ${lead.name},</p><p>Great news — a finalist spot opened up, and <strong>${promoted.businessName}</strong> has been promoted from the alternate list to a ${cycle.year} ${tenant.name} finalist!</p><p><a href="${dashboardUrl}">Confirm your finalist spot now →</a></p>`,
        });
      }
    }

    return NextResponse.json({ ok: true, promoted, emailed });
  }

  // set_pitch_order
  const refused = await asOrganizer(async (tx) => {
    await lockApplications(tx, cycle.id, inArray(applications.id, parsed.order));
    for (let i = 0; i < parsed.order.length; i++) {
      await tx
        .update(applications)
        .set({ pitchOrder: i + 1, updatedAt: new Date() })
        .where(
          and(
            eq(applications.id, parsed.order[i]),
            eq(applications.cycleId, cycle.id)
          )
        );
    }
    return null;
  });

  return refused ?? NextResponse.json({ ok: true });
}
