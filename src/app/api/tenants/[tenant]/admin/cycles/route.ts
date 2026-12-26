import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  cycles,
  type CycleAgendaItem,
  type CycleKeynote,
  type CyclePrize,
  type CycleTimelineItem,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import {
  DEFAULT_FINAL_RUBRIC,
  DEFAULT_SCREENING_RUBRIC,
} from "@/lib/domain/rubric";
import {
  parseOptionalDateInput,
  validateCycleDates,
} from "@/lib/domain/admin";
import { withCurrentTimeline } from "@/lib/domain/retired-text";
import { whileAllowed } from "@/lib/access";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import type { Tx } from "@/lib/tenant-admins";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, activeCycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const list = await db
    .select()
    .from(cycles)
    .where(eq(cycles.tenantId, tenant.id))
    .orderBy(desc(cycles.year));

  return NextResponse.json({ cycles: list.map(withCurrentTimeline) });
}

const isAdmin = (roles: { isAdmin: boolean }) => roles.isAdmin;

/** Call before making another cycle active. Holds the school's cycles in id order. */
async function stopActiveCycle(tx: Tx, tenantId: string) {
  await tx
    .select({ id: cycles.id })
    .from(cycles)
    .where(eq(cycles.tenantId, tenantId))
    .orderBy(asc(cycles.id))
    .for("no key update");
  await tx
    .update(cycles)
    .set({ isActive: false, updatedAt: new Date() })
    .where(eq(cycles.tenantId, tenantId));
}

const prizeSchema = z.object({
  rank: z.string().min(1).max(40),
  placeLabel: z.string().max(80).default(""),
  amount: z.string().max(40).default(""),
  title: z.string().min(1).max(120),
  description: z.string().max(400).default(""),
  sponsorName: z.string().max(120).optional(),
  sponsorLogoUrl: z.string().max(300).optional(),
  sponsorWanted: z.boolean().optional(),
  featured: z.boolean().optional(),
});

const timelineItemSchema = z.object({
  dateLabel: z.string().min(1).max(80),
  subLabel: z.string().max(80).default(""),
  title: z.string().min(1).max(160),
  description: z.string().max(500).default(""),
  highlight: z.boolean().optional(),
});

const agendaItemSchema = z.object({
  time: z.string().min(1).max(60),
  title: z.string().min(1).max(160),
  detail: z.string().max(400).optional(),
  highlight: z.boolean().optional(),
});

const keynoteSchema = z.object({
  name: z.string().min(1).max(140),
  role: z.string().max(200).default(""),
  photoUrl: z.string().max(300).optional(),
  photoWebpUrl: z.string().max(300).optional(),
});

const createCycleSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(2).max(160),
  venue: z.string().max(240).optional().default(""),
  finalDateLabel: z.string().max(120).optional().default(""),
  finalDayShort: z.string().max(40).optional().default(""),
  finalDaySub: z.string().max(80).optional().default(""),
  finalMetaLine: z.string().max(200).optional().default(""),
  opensAt: z.string().optional().nullable(),
  deadlineAt: z.string().optional().nullable(),
  finalistsAnnouncedAt: z.string().optional().nullable(),
  finalEventAt: z.string().optional().nullable(),
  makeActive: z.boolean().optional().default(false),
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

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(caller.user, tenant.id, activeCycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof createCycleSchema>;
  try {
    parsed = createCycleSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid cycle fields." }, { status: 400 });
  }

  const opensParsed = parseOptionalDateInput(parsed.opensAt, "Applications open date");
  const deadlineParsed = parseOptionalDateInput(parsed.deadlineAt, "Application deadline");
  const announcedParsed = parseOptionalDateInput(
    parsed.finalistsAnnouncedAt,
    "Finalists announcement date"
  );
  const finalParsed = parseOptionalDateInput(parsed.finalEventAt, "Live final event date");

  for (const r of [opensParsed, deadlineParsed, announcedParsed, finalParsed]) {
    if (!r.ok) {
      return NextResponse.json({ error: r.error }, { status: 400 });
    }
  }

  const dateOrder = validateCycleDates({
    opensAt: opensParsed.ok ? opensParsed.value : null,
    deadlineAt: deadlineParsed.ok ? deadlineParsed.value : null,
    finalistsAnnouncedAt: announcedParsed.ok ? announcedParsed.value : null,
    finalEventAt: finalParsed.ok ? finalParsed.value : null,
  });
  if (!dateOrder.ok) {
    return NextResponse.json({ error: dateOrder.error }, { status: 400 });
  }

  const scope = { tenantId: tenant.id, cycleId: activeCycle?.id };
  try {
    const created = await whileAllowed(caller, scope, isAdmin, async (tx) => {
      if (parsed.makeActive) await stopActiveCycle(tx, tenant.id);

      const [row] = await tx
        .insert(cycles)
        .values({
          id: newId("cyc"),
          tenantId: tenant.id,
          slug: parsed.slug,
          year: parsed.year,
          title: parsed.title.trim(),
          subtitle: `${tenant.shortName} · ${parsed.year}`,
          isActive: parsed.makeActive,
          phase: "upcoming",
          venue: parsed.venue.trim(),
          finalDateLabel: parsed.finalDateLabel.trim(),
          finalDayShort: parsed.finalDayShort.trim(),
          finalDaySub: parsed.finalDaySub.trim(),
          finalMetaLine: parsed.finalMetaLine.trim(),
          opensAt: opensParsed.ok ? opensParsed.value : null,
          deadlineAt: deadlineParsed.ok ? deadlineParsed.value : null,
          finalistsAnnouncedAt: announcedParsed.ok ? announcedParsed.value : null,
          finalEventAt: finalParsed.ok ? finalParsed.value : null,
          screeningRubric: DEFAULT_SCREENING_RUBRIC,
          finalRubric: DEFAULT_FINAL_RUBRIC,
        })
        .returning();

      return row;
    });

    if (created instanceof NextResponse) return created;
    return NextResponse.json({ cycle: withCurrentTimeline(created) }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("cycles_tenant_slug_uq")) {
      return NextResponse.json(
        { error: `A cycle with slug "${parsed.slug}" already exists.` },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Could not create cycle." },
      { status: 500 }
    );
  }
}

const patchCycleSchema = z.object({
  cycleId: z.string().min(1),
  phase: z
    .enum(["upcoming", "open", "screening", "mentoring", "final", "completed"])
    .optional(),
  isActive: z.boolean().optional(),
  peoplesChoiceOpen: z.boolean().optional(),
  title: z.string().min(1).max(160).optional(),
  venue: z.string().max(240).optional(),
  finalDateLabel: z.string().max(120).optional(),
  finalDayShort: z.string().max(40).optional(),
  finalDaySub: z.string().max(80).optional(),
  finalMetaLine: z.string().max(200).optional(),
  pitchFormatLabel: z.string().max(160).optional(),
  opensAt: z.string().optional().nullable(),
  deadlineAt: z.string().optional().nullable(),
  finalistsAnnouncedAt: z.string().optional().nullable(),
  finalEventAt: z.string().optional().nullable(),
  maxSlides: z.number().int().min(1).max(100).optional(),
  maxTeamSize: z.number().int().min(1).max(20).optional(),
  maxFinalists: z.number().int().min(1).max(50).optional(),
  existingBusinessCapUsd: z.number().int().min(0).max(10_000_000).optional(),
  prizes: z.array(prizeSchema).optional(),
  timeline: z.array(timelineItemSchema).optional(),
  agenda: z.array(agendaItemSchema).optional(),
  keynote: keynoteSchema.nullable().optional(),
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

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(caller.user, tenant.id, activeCycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Only the results route publishes, because it checks the winners.
  if (body && typeof body === "object" && "resultsPublished" in body) {
    return NextResponse.json(
      { error: "Results can only be published from Deliberation & Results. Nothing was changed." },
      { status: 400 }
    );
  }

  let parsed: z.infer<typeof patchCycleSchema>;
  try {
    parsed = patchCycleSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid cycle update." }, { status: 400 });
  }

  const [existing] = await db
    .select()
    .from(cycles)
    .where(and(eq(cycles.id, parsed.cycleId), eq(cycles.tenantId, tenant.id)))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Cycle not found" }, { status: 404 });
  }

  const updates: Partial<typeof cycles.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (parsed.phase !== undefined) updates.phase = parsed.phase;
  if (parsed.isActive !== undefined) updates.isActive = parsed.isActive;
  if (parsed.peoplesChoiceOpen !== undefined)
    updates.peoplesChoiceOpen = parsed.peoplesChoiceOpen;
  if (parsed.title !== undefined) updates.title = parsed.title.trim();
  if (parsed.venue !== undefined) updates.venue = parsed.venue.trim();
  if (parsed.finalDateLabel !== undefined)
    updates.finalDateLabel = parsed.finalDateLabel.trim();
  if (parsed.finalDayShort !== undefined)
    updates.finalDayShort = parsed.finalDayShort.trim();
  if (parsed.finalDaySub !== undefined)
    updates.finalDaySub = parsed.finalDaySub.trim();
  if (parsed.finalMetaLine !== undefined)
    updates.finalMetaLine = parsed.finalMetaLine.trim();
  if (parsed.pitchFormatLabel !== undefined)
    updates.pitchFormatLabel = parsed.pitchFormatLabel.trim();

  if (parsed.opensAt !== undefined) {
    const r = parseOptionalDateInput(parsed.opensAt, "Applications open date");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    updates.opensAt = r.value;
  }
  if (parsed.deadlineAt !== undefined) {
    const r = parseOptionalDateInput(parsed.deadlineAt, "Application deadline");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    updates.deadlineAt = r.value;
  }
  if (parsed.finalistsAnnouncedAt !== undefined) {
    const r = parseOptionalDateInput(
      parsed.finalistsAnnouncedAt,
      "Finalists announcement date"
    );
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    updates.finalistsAnnouncedAt = r.value;
  }
  if (parsed.finalEventAt !== undefined) {
    const r = parseOptionalDateInput(parsed.finalEventAt, "Live final event date");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    updates.finalEventAt = r.value;
  }

  // Validate chronological consistency when any milestone date is being changed
  if (
    parsed.opensAt !== undefined ||
    parsed.deadlineAt !== undefined ||
    parsed.finalistsAnnouncedAt !== undefined ||
    parsed.finalEventAt !== undefined
  ) {
    const dateCheck = validateCycleDates({
      opensAt: updates.opensAt !== undefined ? updates.opensAt : existing.opensAt,
      deadlineAt:
        updates.deadlineAt !== undefined ? updates.deadlineAt : existing.deadlineAt,
      finalistsAnnouncedAt:
        updates.finalistsAnnouncedAt !== undefined
          ? updates.finalistsAnnouncedAt
          : existing.finalistsAnnouncedAt,
      finalEventAt:
        updates.finalEventAt !== undefined
          ? updates.finalEventAt
          : existing.finalEventAt,
    });
    if (!dateCheck.ok) {
      return NextResponse.json({ error: dateCheck.error }, { status: 400 });
    }
  }

  if (parsed.maxSlides !== undefined) updates.maxSlides = parsed.maxSlides;
  if (parsed.maxTeamSize !== undefined) updates.maxTeamSize = parsed.maxTeamSize;
  if (parsed.maxFinalists !== undefined)
    updates.maxFinalists = parsed.maxFinalists;
  if (parsed.existingBusinessCapUsd !== undefined)
    updates.existingBusinessCapUsd = parsed.existingBusinessCapUsd;
  if (parsed.prizes !== undefined)
    updates.prizes = parsed.prizes as CyclePrize[];
  if (parsed.timeline !== undefined)
    updates.timeline = parsed.timeline as CycleTimelineItem[];
  if (parsed.agenda !== undefined)
    updates.agenda = parsed.agenda as CycleAgendaItem[];
  if (parsed.keynote !== undefined)
    updates.keynote = parsed.keynote as CycleKeynote | null;

  const scope = { tenantId: tenant.id, cycleId: activeCycle?.id };
  const updated = await whileAllowed(caller, scope, isAdmin, async (tx) => {
    if (parsed.isActive === true) await stopActiveCycle(tx, tenant.id);

    const [row] = await tx
      .update(cycles)
      .set(updates)
      .where(and(eq(cycles.id, parsed.cycleId), eq(cycles.tenantId, tenant.id)))
      .returning();
    return row;
  });

  if (updated instanceof NextResponse) return updated;
  if (!updated) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  return NextResponse.json({ cycle: withCurrentTimeline(updated) });
}
