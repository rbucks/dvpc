import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, user as userTable } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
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

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ error: "No active cycle." }, { status: 400 });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof actionSchema>;
  try {
    parsed = actionSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid finalist action." }, { status: 400 });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const dashboardUrl = `${baseUrl}/${tenant.slug}/dashboard`;

  if (parsed.action === "set_status") {
    const [updated] = await db
      .update(applications)
      .set({
        status: parsed.status,
        ...(parsed.alternateOrder !== undefined
          ? { alternateOrder: parsed.alternateOrder }
          : {}),
        ...(parsed.pitchOrder !== undefined
          ? { pitchOrder: parsed.pitchOrder }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(applications.id, parsed.applicationId),
          eq(applications.tenantId, tenant.id),
          eq(applications.cycleId, cycle.id)
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }

    if (
      parsed.notify &&
      (parsed.status === "finalist" ||
        parsed.status === "alternate" ||
        parsed.status === "not_selected")
    ) {
      const [lead] = await db
        .select({ email: userTable.email, name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, updated.leadUserId))
        .limit(1);

      if (lead) {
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

    return NextResponse.json({ ok: true, application: updated });
  }

  if (parsed.action === "promote_alternate") {
    if (parsed.withdrawnApplicationId) {
      await db
        .update(applications)
        .set({
          status: "withdrawn",
          finalistConfirmed: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(applications.id, parsed.withdrawnApplicationId),
            eq(applications.cycleId, cycle.id)
          )
        );
    }

    let altId = parsed.alternateApplicationId;
    if (!altId) {
      const [nextAlt] = await db
        .select({ id: applications.id })
        .from(applications)
        .where(
          and(
            eq(applications.cycleId, cycle.id),
            eq(applications.status, "alternate")
          )
        )
        .orderBy(asc(applications.alternateOrder), asc(applications.updatedAt))
        .limit(1);
      altId = nextAlt?.id;
    }

    if (!altId) {
      return NextResponse.json(
        { error: "No alternates available to promote." },
        { status: 400 }
      );
    }

    const [promoted] = await db
      .update(applications)
      .set({ status: "finalist", updatedAt: new Date() })
      .where(
        and(eq(applications.id, altId), eq(applications.cycleId, cycle.id))
      )
      .returning();

    if (promoted) {
      const [lead] = await db
        .select({ email: userTable.email, name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, promoted.leadUserId))
        .limit(1);

      if (lead) {
        await sendEmail({
          tenantId: tenant.id,
          to: lead.email,
          subject: `You're in! ${promoted.businessName} has been promoted to ${cycle.year} Finalist`,
          text: `Hi ${lead.name},\n\nGreat news — a finalist spot opened up, and "${promoted.businessName}" has been promoted from the alternate list to a ${cycle.year} ${tenant.name} finalist!\n\nPlease log in promptly to confirm your attendance, upload your final-draft deck, and add an optional 1-minute YouTube video:\n${dashboardUrl}\n`,
          html: `<p>Hi ${lead.name},</p><p>Great news — a finalist spot opened up, and <strong>${promoted.businessName}</strong> has been promoted from the alternate list to a ${cycle.year} ${tenant.name} finalist!</p><p><a href="${dashboardUrl}">Confirm your finalist spot now →</a></p>`,
        });
      }
    }

    return NextResponse.json({ ok: true, promoted });
  }

  // set_pitch_order
  await db.transaction(async (tx) => {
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
  });

  return NextResponse.json({ ok: true });
}
