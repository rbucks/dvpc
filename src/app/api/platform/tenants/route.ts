import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, tenants } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";
import {
  DEFAULT_4CD_MARKETING_CONTENT,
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
  const user = await getCurrentUser();
  if (!user || !user.isSuperAdmin) {
    return NextResponse.json({ error: "Super-admin required." }, { status: 403 });
  }

  let parsed: z.infer<typeof createTenantSchema>;
  try {
    parsed = createTenantSchema.parse(await req.json());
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

  const [created] = await db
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
      marketingContent: {
        ...DEFAULT_4CD_MARKETING_CONTENT,
        districtBarPrefix: "Hosted by ",
        districtBarName: parsed.name.trim(),
        districtBarShort: `(${parsed.shortName.trim()})`,
        districtColleges: [parsed.name.trim()],
        heroEyebrowSuffix: parsed.shortName.trim(),
        heroTitleTop: parsed.shortName.trim(),
        heroTitleAccent: "Pitch Competition",
        heroLede: `Welcome to the ${parsed.name.trim()} portal. Create an account, verify your phone, and submit your pitch deck.`,
        aboutHeading: `About ${parsed.shortName.trim()}`,
        aboutLead: `Open to students and community members at ${parsed.name.trim()}.`,
        aboutParagraphs: [
          "Customize this copy and theme anytime from your tenant admin console.",
        ],
        enrollmentChips: [{ label: parsed.name.trim(), featured: true }],
        contactEmail: parsed.contactEmail || user.email,
        contactOrg: parsed.name.trim(),
        contactAddressLines: [],
        websiteUrl: "",
        gallery: [],
        pastJudges: [],
      },
      requirePhoneVerification: true,
    })
    .returning();

  await db.insert(cycles).values({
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

  return NextResponse.json({ tenant: created }, { status: 201 });
}
