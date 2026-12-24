import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { cycles } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import {
  DEFAULT_FINAL_RUBRIC,
  DEFAULT_SCREENING_RUBRIC,
} from "@/lib/domain/rubric";
import { newId } from "@/lib/id";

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

  const roles = await getTenantUserRoles(user, tenant.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const list = await db
    .select()
    .from(cycles)
    .where(eq(cycles.tenantId, tenant.id))
    .orderBy(desc(cycles.year));

  return NextResponse.json({ cycles: list });
}

const createCycleSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(2).max(160),
  venue: z.string().max(240).optional().default(""),
  finalDateLabel: z.string().max(120).optional().default(""),
  finalDayShort: z.string().max(40).optional().default(""),
  finalDaySub: z.string().max(80).optional().default(""),
  deadlineAt: z.string().optional().nullable(),
  makeActive: z.boolean().optional().default(true),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const roles = await getTenantUserRoles(user, tenant.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof createCycleSchema>;
  try {
    parsed = createCycleSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid cycle fields." }, { status: 400 });
  }

  if (parsed.makeActive) {
    await db
      .update(cycles)
      .set({ isActive: false })
      .where(eq(cycles.tenantId, tenant.id));
  }

  const [created] = await db
    .insert(cycles)
    .values({
      id: newId("cyc"),
      tenantId: tenant.id,
      slug: parsed.slug,
      year: parsed.year,
      title: parsed.title,
      subtitle: `${tenant.shortName} · ${parsed.year}`,
      isActive: parsed.makeActive,
      phase: "upcoming",
      venue: parsed.venue,
      finalDateLabel: parsed.finalDateLabel,
      finalDayShort: parsed.finalDayShort,
      finalDaySub: parsed.finalDaySub,
      deadlineAt: parsed.deadlineAt ? new Date(parsed.deadlineAt) : null,
      screeningRubric: DEFAULT_SCREENING_RUBRIC,
      finalRubric: DEFAULT_FINAL_RUBRIC,
    })
    .returning();

  return NextResponse.json({ cycle: created }, { status: 201 });
}

const patchCycleSchema = z.object({
  cycleId: z.string().min(1),
  phase: z
    .enum(["upcoming", "open", "screening", "mentoring", "final", "completed"])
    .optional(),
  isActive: z.boolean().optional(),
  peoplesChoiceOpen: z.boolean().optional(),
  resultsPublished: z.boolean().optional(),
  title: z.string().min(1).max(160).optional(),
  venue: z.string().max(240).optional(),
  finalDateLabel: z.string().max(120).optional(),
  finalDayShort: z.string().max(40).optional(),
  finalDaySub: z.string().max(80).optional(),
  finalMetaLine: z.string().max(200).optional(),
  pitchFormatLabel: z.string().max(160).optional(),
  deadlineAt: z.string().optional().nullable(),
  maxSlides: z.number().int().min(1).max(100).optional(),
  maxTeamSize: z.number().int().min(1).max(20).optional(),
  maxFinalists: z.number().int().min(1).max(50).optional(),
  prizes: z.array(z.record(z.string(), z.unknown())).optional(),
  timeline: z.array(z.record(z.string(), z.unknown())).optional(),
  agenda: z.array(z.record(z.string(), z.unknown())).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const roles = await getTenantUserRoles(user, tenant.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let parsed: z.infer<typeof patchCycleSchema>;
  try {
    parsed = patchCycleSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid cycle update." }, { status: 400 });
  }

  if (parsed.isActive === true) {
    await db
      .update(cycles)
      .set({ isActive: false })
      .where(eq(cycles.tenantId, tenant.id));
  }

  const updates: Partial<typeof cycles.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (parsed.phase !== undefined) updates.phase = parsed.phase;
  if (parsed.isActive !== undefined) updates.isActive = parsed.isActive;
  if (parsed.peoplesChoiceOpen !== undefined)
    updates.peoplesChoiceOpen = parsed.peoplesChoiceOpen;
  if (parsed.resultsPublished !== undefined)
    updates.resultsPublished = parsed.resultsPublished;
  if (parsed.title !== undefined) updates.title = parsed.title;
  if (parsed.venue !== undefined) updates.venue = parsed.venue;
  if (parsed.finalDateLabel !== undefined)
    updates.finalDateLabel = parsed.finalDateLabel;
  if (parsed.finalDayShort !== undefined)
    updates.finalDayShort = parsed.finalDayShort;
  if (parsed.finalDaySub !== undefined) updates.finalDaySub = parsed.finalDaySub;
  if (parsed.finalMetaLine !== undefined)
    updates.finalMetaLine = parsed.finalMetaLine;
  if (parsed.pitchFormatLabel !== undefined)
    updates.pitchFormatLabel = parsed.pitchFormatLabel;
  if (parsed.deadlineAt !== undefined) {
    updates.deadlineAt = parsed.deadlineAt ? new Date(parsed.deadlineAt) : null;
  }
  if (parsed.maxSlides !== undefined) updates.maxSlides = parsed.maxSlides;
  if (parsed.maxTeamSize !== undefined) updates.maxTeamSize = parsed.maxTeamSize;
  if (parsed.maxFinalists !== undefined)
    updates.maxFinalists = parsed.maxFinalists;
  if (parsed.prizes !== undefined)
    updates.prizes = parsed.prizes as unknown as (typeof cycles.$inferSelect)["prizes"];
  if (parsed.timeline !== undefined)
    updates.timeline = parsed.timeline as unknown as (typeof cycles.$inferSelect)["timeline"];
  if (parsed.agenda !== undefined)
    updates.agenda = parsed.agenda as unknown as (typeof cycles.$inferSelect)["agenda"];

  const [updated] = await db
    .update(cycles)
    .set(updates)
    .where(and(eq(cycles.id, parsed.cycleId), eq(cycles.tenantId, tenant.id)))
    .returning();

  if (!updated) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  return NextResponse.json({ cycle: updated });
}
