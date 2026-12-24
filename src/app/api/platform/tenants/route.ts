import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, tenants } from "@/db/schema";
import { whileSuperAdmin } from "@/lib/access";
import { getCaller, getCurrentUser } from "@/lib/session";
import { readJson } from "@/lib/request-body";
import {
  buildGenericTenantMarketingContent,
  DEFAULT_4CD_THEME,
  isValidTenantSlug,
} from "@/lib/domain/tenant";
import {
  DEFAULT_FINAL_RUBRIC,
  DEFAULT_SCREENING_RUBRIC,
} from "@/lib/domain/rubric";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !user.isSuperAdmin) {
    return NextResponse.json({ error: "Super-admin required." }, { status: 403 });
  }

  const allTenants = await db
    .select()
    .from(tenants)
    .orderBy(desc(tenants.createdAt));

  const enriched = await Promise.all(
    allTenants.map(async (t) => {
      const [appCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(applications)
        .where(eq(applications.tenantId, t.id));
      const [cycleCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(cycles)
        .where(eq(cycles.tenantId, t.id));
      return {
        ...t,
        applicationCount: appCount?.count ?? 0,
        cycleCount: cycleCount?.count ?? 0,
      };
    })
  );

  return NextResponse.json({ tenants: enriched });
}

const createTenantSchema = z.object({
  slug: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  shortName: z.string().min(2).max(40),
  customDomain: z.string().max(200).optional().nullable(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  contactEmail: z.string().email().optional(),
  initialYear: z.number().int().min(2024).max(2100).optional(),
});

export async function POST(req: NextRequest) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller?.user.isSuperAdmin) {
    return NextResponse.json({ error: "Super-admin required." }, { status: 403 });
  }

  let parsed: z.infer<typeof createTenantSchema>;
  try {
    parsed = createTenantSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid tenant fields." }, { status: 400 });
  }

  const slug = parsed.slug.toLowerCase().trim();
  if (!isValidTenantSlug(slug)) {
    return NextResponse.json(
      {
        error:
          "Handle must be lowercase letters, numbers, and hyphens only (and not a reserved path).",
      },
      { status: 400 }
    );
  }

  const tenantId = newId("tenant");
  const year = parsed.initialYear ?? new Date().getFullYear() + 1;

  const created = await whileSuperAdmin(caller, async (tx) => {
    const [row] = await tx
      .insert(tenants)
      .values({
        id: tenantId,
        slug,
        name: parsed.name.trim(),
        shortName: parsed.shortName.trim(),
        customDomain: parsed.customDomain?.trim().toLowerCase() || null,
        theme: {
          ...DEFAULT_4CD_THEME,
          primary: parsed.primaryColor || DEFAULT_4CD_THEME.primary,
          secondary: parsed.secondaryColor || DEFAULT_4CD_THEME.secondary,
        },
        colleges: [{ name: parsed.name.trim(), featured: true }],
        marketingContent: buildGenericTenantMarketingContent({
          name: parsed.name.trim(),
          shortName: parsed.shortName.trim(),
          contactEmail: parsed.contactEmail || caller.user.email,
        }),
        requirePhoneVerification: true,
      })
      .returning();

    await tx.insert(cycles).values({
      id: newId("cyc"),
      tenantId,
      slug: String(year),
      year,
      title: parsed.name.trim(),
      subtitle: `${parsed.shortName.trim()} · ${year}`,
      isActive: true,
      phase: "open",
      venue: "TBD",
      finalDateLabel: `Fall ${year}`,
      finalDayShort: `Fall`,
      finalDaySub: `${year}`,
      screeningRubric: DEFAULT_SCREENING_RUBRIC,
      finalRubric: DEFAULT_FINAL_RUBRIC,
    });
    return row;
  });
  if (created instanceof NextResponse) return created;

  return NextResponse.json({ tenant: created }, { status: 201 });
}
