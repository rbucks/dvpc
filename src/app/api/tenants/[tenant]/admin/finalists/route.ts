import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  judgeScores,
  user as userTable,
  type DecisionEmail,
} from "@/db/schema";
import { whileAllowed } from "@/lib/access";
import {
  getActiveCycleForTenant,
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
  type CycleRow,
  type TenantRow,
} from "@/lib/session";
import { lockApplications } from "@/lib/application-lock";
import { sendEmail } from "@/lib/comms";
import {
  decisionEmailContent,
  decisionEmailState,
  startDecisionEmail,
  type DecisionEmailState,
} from "@/lib/domain/decision-email";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import type { Tx } from "@/lib/tenant-admins";
import { appUrl } from "@/lib/settings";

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
    action: z.literal("resend_email"),
    applicationId: z.string().min(1),
    /** Send even though the last try may have arrived. */
    evenIfUnknown: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal("restore"),
    applicationId: z.string().min(1),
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

const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code ? { code } : {}) }, { status });

const notFound = () => refuse(404, "Application not found");

const withdrawnResponse = (app: Application) =>
  refuse(
    409,
    `"${app.businessName}" has withdrawn, so its status can't be changed. Nothing was saved and no email was sent. If the withdrawal was a mistake, use Restore first.`,
    "APPLICATION_WITHDRAWN"
  );

const notSubmittedResponse = (app: Application) =>
  refuse(
    409,
    `"${app.businessName}" was never submitted, so its status can't be changed. Nothing was saved and no email was sent.`,
    "APPLICATION_NOT_SUBMITTED"
  );

/** Entries keep their submission time for good, so a team without one never submitted. */
const neverSubmitted = (app: Application) => app.status === "draft" || !app.submittedAt;

async function lockOne(tx: Tx, cycleId: string, id: string): Promise<Application | undefined> {
  return (await lockApplications(tx, cycleId, eq(applications.id, id)))[0];
}

/**
 * Sends the email recorded on a saved entry and saves how it went. Returns null if there
 * was nothing left to announce, because the entry changed between the save and the email.
 */
async function sendDecisionEmail(
  app: Application,
  email: DecisionEmail,
  tenant: TenantRow,
  cycle: CycleRow
): Promise<DecisionEmailState | null> {
  const thisAttempt = and(
    eq(applications.id, app.id),
    eq(applications.status, app.status),
    sql`${applications.decisionEmail}->>'attempt' = ${email.attempt}`
  );
  const [lead] = await db
    .select({ email: userTable.email, name: userTable.name })
    .from(applications)
    .innerJoin(userTable, eq(userTable.id, applications.leadUserId))
    .where(thisAttempt)
    .limit(1);
  if (!lead) return null;

  const baseUrl = appUrl();
  const message = {
    to: lead.email,
    ...decisionEmailContent({
      kind: email.kind,
      leadName: lead.name,
      businessName: app.businessName,
      alternateOrder: app.alternateOrder,
      year: cycle.year,
      tenantName: tenant.name,
      tenantShortName: tenant.shortName,
      dashboardUrl: `${baseUrl}/${tenant.slug}/dashboard`,
    }),
  };
  // The provider rejects a key it has seen with other text, so an email that has changed
  // since the last try, such as a new alternate number, needs its own key.
  const text = createHash("sha256").update(JSON.stringify(message)).digest("hex");
  try {
    const result = await sendEmail({
      ...message,
      tenantId: tenant.id,
      idempotencyKey: `${email.key}-${text.slice(0, 16)}`,
    });
    const status = result.ok ? "sent" : result.mayHaveArrived ? "unknown" : "failed";
    await db
      .update(applications)
      .set({ decisionEmail: { ...email, status } })
      .where(thisAttempt);
    return status;
  } catch (error) {
    // The status change is saved, so do not report the whole request as failed. The email
    // may have gone out before the error, so do not call it failed either.
    console.error("[finalists] The result of a decision email could not be saved.", error);
    await db
      .update(applications)
      .set({ decisionEmail: { ...email, status: "unknown" } })
      .where(thisAttempt)
      .catch(() => undefined);
    return "unknown";
  }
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

  const parse = actionSchema.safeParse(body);
  if (!parse.success) {
    return NextResponse.json({ error: "Invalid finalist action." }, { status: 400 });
  }
  const parsed = parse.data;

  const asOrganizer = <T>(write: (tx: Tx) => Promise<T>) =>
    whileAllowed(
      caller,
      { tenantId: tenant.id, cycleId: cycle.id },
      (current) => current.isAdmin,
      write
    );
  /** Sends the entry's new email, if there is one, after the change has been saved. */
  const announce = async (saved: Application, isNew: boolean) => {
    const email =
      isNew && saved.decisionEmail
        ? await sendDecisionEmail(saved, saved.decisionEmail, tenant, cycle)
        : null;
    return { email, emailed: email === "sent" };
  };

  if (parsed.action === "set_status") {
    const { applicationId, status, alternateOrder, pitchOrder } = parsed;
    const result = await asOrganizer(async (tx) => {
      const app = await lockOne(tx, cycle.id, applicationId);
      if (!app) return notFound();
      // Refuse every other status too: "not selected" would hide the withdrawal, and
      // the next click could then make the team a finalist.
      if (app.status === "withdrawn" && status !== "withdrawn") {
        return withdrawnResponse(app);
      }
      // A draft must not move at all, or a second change could make it a finalist.
      if (
        app.status === "draft" ||
        ((status === "finalist" || status === "alternate") && neverSubmitted(app))
      ) {
        return notSubmittedResponse(app);
      }

      const statusChanged = status !== app.status;
      const changed =
        statusChanged ||
        (status === "alternate" &&
          alternateOrder !== undefined &&
          alternateOrder !== app.alternateOrder);
      const emails =
        parsed.notify &&
        changed &&
        (status === "finalist" || status === "alternate" || status === "not_selected");
      const [updated] = await tx
        .update(applications)
        .set({
          status,
          ...(alternateOrder !== undefined ? { alternateOrder } : {}),
          ...(pitchOrder !== undefined ? { pitchOrder } : {}),
          ...(emails
            ? { decisionEmail: startDecisionEmail(status, newId) }
            : statusChanged
              ? { decisionEmail: null }
              : {}),
          updatedAt: new Date(),
        })
        .where(eq(applications.id, app.id))
        .returning();
      return { updated, emails };
    });
    if (result instanceof NextResponse) return result;
    const { updated, emails } = result;
    return NextResponse.json({
      ok: true,
      application: updated,
      ...(await announce(updated, emails)),
    });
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
            .filter(
              (e) =>
                e.status === "alternate" &&
                e.id !== withdrawnApplicationId &&
                !neverSubmitted(e)
            )
            .sort(byAlternateOrder)[0];
      if (!alternate) {
        return alternateApplicationId
          ? notFound()
          : refuse(400, "No alternates available to promote.");
      }
      if (alternate.status === "withdrawn" || alternate.id === withdrawnApplicationId) {
        return withdrawnResponse(alternate);
      }
      if (neverSubmitted(alternate)) return notSubmittedResponse(alternate);
      const leaving = entries.find((e) => e.id === withdrawnApplicationId);
      if (leaving?.status === "draft") return notSubmittedResponse(leaving);

      const now = new Date();
      if (leaving) {
        await tx
          .update(applications)
          .set({ status: "withdrawn", finalistConfirmed: false, updatedAt: now })
          .where(eq(applications.id, leaving.id));
      }
      const emails = alternate.status !== "finalist";
      const [promoted] = await tx
        .update(applications)
        .set({
          status: "finalist",
          ...(emails ? { decisionEmail: startDecisionEmail("promoted", newId) } : {}),
          updatedAt: now,
        })
        .where(eq(applications.id, alternate.id))
        .returning();
      return { promoted, emails };
    });
    if (result instanceof NextResponse) return result;
    const { promoted, emails } = result;
    return NextResponse.json({ ok: true, promoted, ...(await announce(promoted, emails)) });
  }

  if (parsed.action === "resend_email") {
    const { applicationId, evenIfUnknown } = parsed;
    const result = await asOrganizer(async (tx) => {
      const app = await lockOne(tx, cycle.id, applicationId);
      if (!app) return notFound();
      const last = app.decisionEmail;
      const state = decisionEmailState(app);
      if (!last || !state) {
        return refuse(409, `There is no unsent email for "${app.businessName}".`);
      }
      if (state === "sent") {
        return refuse(409, `The email to "${app.businessName}" was already sent.`, "EMAIL_ALREADY_SENT");
      }
      if (state === "sending") {
        return refuse(409, `The email to "${app.businessName}" is being sent now.`, "EMAIL_SENDING");
      }
      if (state === "unknown" && !evenIfUnknown) {
        return refuse(
          409,
          `The email to "${app.businessName}" may already have arrived. Check with the team before sending it again.`,
          "EMAIL_UNCONFIRMED"
        );
      }
      const [updated] = await tx
        .update(applications)
        .set({ decisionEmail: startDecisionEmail(last.kind, newId, last) })
        .where(eq(applications.id, app.id))
        .returning();
      return updated;
    });
    if (result instanceof NextResponse) return result;
    return NextResponse.json({
      ok: true,
      application: result,
      ...(await announce(result, true)),
    });
  }

  if (parsed.action === "restore") {
    const result = await asOrganizer(async (tx) => {
      const app = await lockOne(tx, cycle.id, parsed.applicationId);
      if (!app) return notFound();
      if (app.status !== "withdrawn") {
        return refuse(
          409,
          `"${app.businessName}" is not withdrawn, so there is nothing to restore.`,
          "APPLICATION_NOT_WITHDRAWN"
        );
      }
      // Clear everything the team held as a finalist or alternate, so none of it comes
      // back if the team is promoted again.
      const [restored] = await tx
        .update(applications)
        .set({
          status: app.submittedAt ? "under_review" : "draft",
          alternateOrder: null,
          pitchOrder: null,
          finalistConfirmed: null,
          finalistConfirmedAt: null,
          awardRank: null,
          isPeoplesChoiceWinner: false,
          decisionEmail: null,
          updatedAt: new Date(),
        })
        .where(eq(applications.id, app.id))
        .returning();
      // Judges keep what they wrote, but it counts only if they submit it again.
      await tx
        .update(judgeScores)
        .set({
          isDraft: true,
          submittedAt: null,
          // Keep what they wrote last, which may be a draft saved after submitting.
          scores: sql`coalesce(${judgeScores.draft}->'scores', ${judgeScores.scores})`,
          totalScore: sql`coalesce((${judgeScores.draft}->>'totalScore')::int, ${judgeScores.totalScore})`,
          notes: sql`CASE WHEN ${judgeScores.draft} IS NULL THEN ${judgeScores.notes}
            ELSE ${judgeScores.draft}->>'notes' END`,
          draft: null,
        })
        .where(eq(judgeScores.applicationId, app.id));
      return restored;
    });
    if (result instanceof NextResponse) return result;
    return NextResponse.json({ ok: true, application: result });
  }

  // set_pitch_order. Only finalists have a place in it: the screen may be out of date.
  const saved = await asOrganizer(async (tx) => {
    await lockApplications(tx, cycle.id, inArray(applications.id, parsed.order));
    for (let i = 0; i < parsed.order.length; i++) {
      await tx
        .update(applications)
        .set({ pitchOrder: i + 1, updatedAt: new Date() })
        .where(
          and(
            eq(applications.id, parsed.order[i]),
            eq(applications.cycleId, cycle.id),
            eq(applications.status, "finalist")
          )
        );
    }
    return null;
  });
  return saved ?? NextResponse.json({ ok: true });
}
