import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
  isDeadlineOpenForCycle,
  isFinalistActionLocked,
  isPhoneVerifiedForTenant,
} from "@/lib/session";
import { newId } from "@/lib/id";
import { sendEmail } from "@/lib/comms";

export const runtime = "nodejs";

const memberSchema = z.object({
  fullName: z.string().min(1).max(120),
  email: z.string().email(),
  college: z.string().max(160).optional().default(""),
  isLead: z.boolean().optional().default(false),
});

const patchSchema = z.object({
  businessName: z.string().min(1).max(160).optional(),
  summary: z.string().max(400).optional(),
  ideaDescription: z.string().max(8000).optional(),
  rationale: z.string().max(8000).optional(),
  college: z.string().min(1).max(160).optional(),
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

  return NextResponse.json({ application: { ...app, members }, cycle });
}

export async function PATCH(
  req: NextRequest,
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
  if (app.leadUserId !== user.id) {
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

  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .limit(1);
  if (!cycle) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  let parsed: z.infer<typeof patchSchema>;
  try {
    parsed = patchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid update payload." }, { status: 400 });
  }

  // Finalist-only actions (confirm/withdraw or optional 1-min YouTube video)
  if (parsed.finalistAction) {
    if (app.status !== "finalist" && app.status !== "alternate") {
      return NextResponse.json(
        { error: "Finalist actions are only available for selected finalists." },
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
    const [updated] = await db
      .update(applications)
      .set(
        parsed.finalistAction === "confirm"
          ? { finalistConfirmed: true, finalistConfirmedAt: now, updatedAt: now }
          : {
              finalistConfirmed: false,
              status: "withdrawn",
              updatedAt: now,
            }
      )
      .where(eq(applications.id, app.id))
      .returning();
    return NextResponse.json({ application: updated });
  }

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
    const [updated] = await db
      .update(applications)
      .set({ youtubeVideoUrl: cleaned, updatedAt: new Date() })
      .where(eq(applications.id, app.id))
      .returning();
    return NextResponse.json({ application: updated });
  }

  // Pre-deadline editing/submitting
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
        { error: "External deck link must start with https:// or http://" },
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
  if (parsed.submit === true) {
    if (!nextState.summary || !nextState.ideaDescription) {
      return NextResponse.json(
        { error: "Business summary and description are required to submit." },
        { status: 400 }
      );
    }
    if (!app.initialDeckUrl && !nextState.externalDeckUrl) {
      return NextResponse.json(
        {
          error: `Please upload your PDF pitch deck (up to ${cycle.maxSlides} slides) or provide an external deck link before submitting.`,
        },
        { status: 400 }
      );
    }
    if (!nextState.courseEnrolledConfirmed) {
      return NextResponse.json(
        { error: "Please confirm your active course enrollment." },
        { status: 400 }
      );
    }
    if (nextState.isExistingBusiness && !nextState.underRevenueCapConfirmed) {
      return NextResponse.json(
        {
          error: `Existing businesses must confirm under $${cycle.existingBusinessCapUsd.toLocaleString()} in total assets or annual revenue.`,
        },
        { status: 400 }
      );
    }
    if (nextState.isRepeatEntrant && !nextState.newConceptConfirmed) {
      return NextResponse.json(
        { error: "Repeat entrants must confirm this is a different concept." },
        { status: 400 }
      );
    }
    if (!nextState.ipAgreementConfirmed) {
      return NextResponse.json(
        { error: "Please accept the ownership & promotional-use terms." },
        { status: 400 }
      );
    }
  }

  const wasSubmitted = Boolean(app.submittedAt);
  const now = new Date();
  const [updated] = await db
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
    await db
      .delete(applicationMembers)
      .where(eq(applicationMembers.applicationId, app.id));
    const list = parsed.members.slice(0, cycle.maxTeamSize);
    if (list.length > 0) {
      const hasLead = list.some((m) => m.isLead);
      await db.insert(applicationMembers).values(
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

  if (parsed.submit === true && !wasSubmitted) {
    await sendEmail({
      tenantId: tenant.id,
      to: user.email,
      subject: `Application received: ${updated.businessName} (${tenant.shortName})`,
      text: `Hi ${user.name},\n\nYour application for "${updated.businessName}" has been submitted for the ${cycle.year} ${tenant.name}.\n\nView your status at ${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/${tenant.slug}/dashboard.\n`,
      html: `<p>Hi ${user.name},</p><p>Your application for <strong>${updated.businessName}</strong> has been submitted for the ${cycle.year} ${tenant.name}.</p>`,
    });
  }

  const members = await db
    .select()
    .from(applicationMembers)
    .where(eq(applicationMembers.applicationId, app.id));

  return NextResponse.json({ application: { ...updated, members } });
}
