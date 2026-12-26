import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import { lockApplication } from "@/lib/application-lock";
import {
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
  isDeadlineOpenForCycle,
  isFinalistActionLocked,
  isPhoneVerifiedForTenant,
} from "@/lib/session";
import { whileSignedIn } from "@/lib/access";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import { hideDraftAwards } from "@/lib/domain/results";
import { sendEmail } from "@/lib/comms";
import { stateAfter, type EmailState } from "@/lib/domain/email-record";
import {
  canDeleteApplication,
  canWithdrawApplication,
  formatSubmissionReceiptEmail,
  validateApplicationSubmission,
  zodIssuesToFieldErrors,
} from "@/lib/domain/application";
import { appUrl } from "@/lib/settings";

export const runtime = "nodejs";

const memberSchema = z.object({
  fullName: z.string().min(1, "Team member name is required.").max(120),
  email: z.string().email("Enter a valid email address."),
  college: z.string().max(160).optional().default(""),
  isLead: z.boolean().optional().default(false),
});

const patchSchema = z.object({
  businessName: z
    .string()
    .min(1, "Business or project name is required.")
    .max(160, "Business name must be 160 characters or fewer.")
    .optional(),
  summary: z
    .string()
    .max(400, "Summary must be 400 characters or fewer.")
    .optional(),
  ideaDescription: z
    .string()
    .max(8000, "Description must be 8,000 characters or fewer.")
    .optional(),
  rationale: z
    .string()
    .max(8000, "Rationale must be 8,000 characters or fewer.")
    .optional(),
  // May be empty in a draft. Submitting checks it.
  college: z.string().max(160).optional(),
  enrollmentType: z.enum(["credit", "dual_enrollment", "non_credit"]).optional(),
  courseEnrolledConfirmed: z.boolean().optional(),
  isExistingBusiness: z.boolean().optional(),
  underRevenueCapConfirmed: z.boolean().optional(),
  isRepeatEntrant: z.boolean().optional(),
  newConceptConfirmed: z.boolean().optional(),
  ipAgreementConfirmed: z.boolean().optional(),
  externalDeckUrl: z.string().max(500).optional().nullable(),
  youtubeVideoUrl: z.string().max(500).optional().nullable(),
  members: z.array(memberSchema).max(5).optional(),
  submit: z.boolean().optional(),
  action: z.enum(["withdraw"]).optional(),
  finalistAction: z.enum(["confirm", "withdraw"]).optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const [app] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!app) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const roles = await getTenantUserRoles(user, tenant.id, app.cycleId);
  if (app.leadUserId !== user.id && !roles.isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const members = await db
    .select()
    .from(applicationMembers)
    .where(eq(applicationMembers.applicationId, app.id));
  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .limit(1);

  const visible = roles.isAdmin
    ? app
    : hideDraftAwards(app, Boolean(cycle?.resultsPublished));
  return NextResponse.json({ application: { ...visible, members }, cycle });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const rawBody = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { user } = caller;

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const [owned] = await db
    .select({ leadUserId: applications.leadUserId })
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (owned.leadUserId !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!isPhoneVerifiedForTenant(user, tenant)) {
    return NextResponse.json(
      {
        error: "Please verify your phone number via SMS code before updating your application.",
        code: "PHONE_VERIFICATION_REQUIRED",
      },
      { status: 403 }
    );
  }

  const parseResult = patchSchema.safeParse(rawBody);
  if (!parseResult.success) {
    const formatted = zodIssuesToFieldErrors(parseResult.error.issues);
    return NextResponse.json(formatted, { status: 400 });
  }
  const parsed = parseResult.data;

  const result = await whileSignedIn(caller, async (tx) => {
    const locked = await lockApplication(tx, tenant.id, id);
    if (!locked) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { app, cycle } = locked;

    // Safe withdrawal for submitted, under_review, alternate, and finalist entries
    if (parsed.action === "withdraw" || parsed.finalistAction === "withdraw") {
      const check = canWithdrawApplication(app.status, cycle.phase, true);
      if (!check.ok) {
        return NextResponse.json(
          { error: check.error },
          { status: check.statusCode ?? 400 }
        );
      }
      const now = new Date();
      const [updated] = await tx
        .update(applications)
        .set({
          status: "withdrawn",
          finalistConfirmed:
            app.status === "finalist" ? false : app.finalistConfirmed,
          updatedAt: now,
        })
        .where(eq(applications.id, app.id))
        .returning();
      return NextResponse.json({
        application: hideDraftAwards(updated, cycle.resultsPublished),
      });
    }

    // Finalist-only attendance confirmation
    if (parsed.finalistAction === "confirm") {
      if (app.status !== "finalist") {
        return NextResponse.json(
          { error: "Finalist confirmation is only available for selected finalists." },
          { status: 400 }
        );
      }
      if (isFinalistActionLocked(cycle.phase)) {
        return NextResponse.json(
          {
            error:
              "Finalist attendance confirmations and withdrawals are locked once the live final begins.",
          },
          { status: 403 }
        );
      }
      const now = new Date();
      const [updated] = await tx
        .update(applications)
        .set({
          finalistConfirmed: true,
          finalistConfirmedAt: now,
          updatedAt: now,
        })
        .where(eq(applications.id, app.id))
        .returning();
      return NextResponse.json({
        application: hideDraftAwards(updated, cycle.resultsPublished),
      });
    }

    // Finalist optional 1-min YouTube video link
    if (app.status === "finalist" && parsed.youtubeVideoUrl !== undefined) {
      if (isFinalistActionLocked(cycle.phase)) {
        return NextResponse.json(
          {
            error:
              "Finalist video links are locked once the live final begins.",
          },
          { status: 403 }
        );
      }
      const cleaned = parsed.youtubeVideoUrl?.trim() || null;
      if (cleaned) {
        try {
          const u = new URL(cleaned);
          if (!["http:", "https:"].includes(u.protocol)) throw new Error("bad");
        } catch {
          return NextResponse.json(
            { error: "YouTube URL must be a valid https:// link." },
            { status: 400 }
          );
        }
      }
      const [updated] = await tx
        .update(applications)
        .set({ youtubeVideoUrl: cleaned, updatedAt: new Date() })
        .where(eq(applications.id, app.id))
        .returning();
      return NextResponse.json({
        application: hideDraftAwards(updated, cycle.resultsPublished),
      });
    }

    // Pre-deadline editing/submitting
    if (app.status !== "draft" && app.status !== "submitted") {
      return NextResponse.json(
        { error: `Entries with status "${app.status}" can no longer be edited.` },
        { status: 403 }
      );
    }

    if (!isDeadlineOpenForCycle(cycle, app.deadlineOverrideUntil)) {
      return NextResponse.json(
        { error: "The application deadline has passed." },
        { status: 403 }
      );
    }

    if (parsed.externalDeckUrl) {
      try {
        const u = new URL(parsed.externalDeckUrl);
        if (!["http:", "https:"].includes(u.protocol)) throw new Error("bad");
      } catch {
        return NextResponse.json(
          {
            error: "External deck link must start with https:// or http://",
            fieldErrors: {
              externalDeckUrl:
                "External deck link must start with https:// or http://",
            },
          },
          { status: 400 }
        );
      }
    }

    const nextState = {
      businessName: parsed.businessName?.trim() ?? app.businessName,
      summary: parsed.summary?.trim() ?? app.summary,
      ideaDescription: parsed.ideaDescription?.trim() ?? app.ideaDescription,
      rationale: parsed.rationale?.trim() ?? app.rationale,
      college: parsed.college?.trim() ?? app.college,
      enrollmentType: parsed.enrollmentType ?? app.enrollmentType,
      courseEnrolledConfirmed:
        parsed.courseEnrolledConfirmed ?? app.courseEnrolledConfirmed,
      isExistingBusiness: parsed.isExistingBusiness ?? app.isExistingBusiness,
      underRevenueCapConfirmed:
        parsed.underRevenueCapConfirmed ?? app.underRevenueCapConfirmed,
      isRepeatEntrant: parsed.isRepeatEntrant ?? app.isRepeatEntrant,
      newConceptConfirmed: parsed.newConceptConfirmed ?? app.newConceptConfirmed,
      ipAgreementConfirmed: parsed.ipAgreementConfirmed ?? app.ipAgreementConfirmed,
      externalDeckUrl:
        parsed.externalDeckUrl !== undefined
          ? parsed.externalDeckUrl?.trim() || null
          : app.externalDeckUrl,
    };

    const willSubmit = parsed.submit === true || app.status === "submitted";
    if (willSubmit) {
      const check = validateApplicationSubmission({
        ...nextState,
        initialDeckUrl: app.initialDeckUrl,
        maxSlides: cycle.maxSlides,
        existingBusinessCapUsd: cycle.existingBusinessCapUsd,
      });
      if (!check.ok) {
        return NextResponse.json(
          { error: check.error, fieldErrors: check.fieldErrors },
          { status: 400 }
        );
      }
    }

    const wasSubmitted = Boolean(app.submittedAt);
    const now = new Date();
    const [updated] = await tx
      .update(applications)
      .set({
        ...nextState,
        status: willSubmit ? "submitted" : "draft",
        submittedAt: willSubmit && !wasSubmitted ? now : app.submittedAt,
        updatedAt: now,
      })
      .where(eq(applications.id, app.id))
      .returning();

    if (parsed.members) {
      await tx
        .delete(applicationMembers)
        .where(eq(applicationMembers.applicationId, app.id));
      const list = parsed.members.slice(0, cycle.maxTeamSize);
      if (list.length > 0) {
        const hasLead = list.some((m) => m.isLead);
        await tx.insert(applicationMembers).values(
          list.map((m, i) => ({
            id: newId("mem"),
            applicationId: app.id,
            fullName: m.fullName.trim(),
            email: m.email.toLowerCase().trim(),
            college: m.college?.trim() || nextState.college,
            isLead: hasLead ? Boolean(m.isLead) : i === 0,
          }))
        );
      }
    }

    const members = await tx
      .select()
      .from(applicationMembers)
      .where(eq(applicationMembers.applicationId, app.id));

    return {
      updated,
      members,
      cycle,
      now,
      firstSubmission: parsed.submit === true && !wasSubmitted,
    };
  });
  if (result instanceof NextResponse) return result;
  const { updated, members, cycle, now } = result;

  let receiptState: EmailState | undefined;
  if (result.firstSubmission) {
    const nextMilestoneLabel = cycle.finalistsAnnouncedAt
      ? "Finalists Announced"
      : cycle.finalEventAt
      ? "Live Pitch Final"
      : null;
    const nextMilestoneDate =
      cycle.finalistsAnnouncedAt ?? cycle.finalEventAt ?? null;

    const receipt = formatSubmissionReceiptEmail({
      recipientName: user.name,
      applicationId: updated.id,
      businessName: updated.businessName,
      tenantName: tenant.name,
      tenantShortName: tenant.shortName,
      tenantSlug: tenant.slug,
      cycleYear: cycle.year,
      submittedAt: updated.submittedAt ?? now,
      slideCount: updated.initialDeckSlideCount,
      maxSlides: cycle.maxSlides,
      deckFilename: updated.initialDeckFilename,
      members,
      nextMilestoneLabel,
      nextMilestoneDate,
      baseUrl: appUrl(),
    });

    receiptState = stateAfter(
      await sendEmail({
        tenantId: tenant.id,
        to: user.email,
        subject: receipt.subject,
        text: receipt.text,
        html: receipt.html,
      })
    );
  }

  return NextResponse.json({
    application: {
      ...hideDraftAwards(updated, cycle.resultsPublished),
      members,
    },
    /** Set only by the first submission, which sends the one receipt. */
    receipt: receiptState,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { user } = caller;

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  return whileSignedIn(caller, async (tx) => {
    const locked = await lockApplication(tx, tenant.id, id);
    if (!locked) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { app } = locked;

    const check = canDeleteApplication(app.status, app.leadUserId === user.id);
    if (!check.ok) {
      return NextResponse.json(
        { error: check.error },
        { status: check.statusCode ?? 400 }
      );
    }

    await tx.delete(applications).where(eq(applications.id, app.id));
    return NextResponse.json({ ok: true, deletedId: app.id });
  });
}
