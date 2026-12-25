import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { tenants } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileSchoolAdmin } from "@/lib/access";
import { readJson } from "@/lib/request-body";

export const runtime = "nodejs";

const patchSettingsSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  shortName: z.string().min(2).max(40).optional(),
  customDomain: z.string().max(200).optional().nullable(),
  requirePhoneVerification: z.boolean().optional(),
  theme: z.record(z.string(), z.unknown()).optional(),
  colleges: z
    .array(
      z.object({
        name: z.string().min(1),
        campus: z.string().optional(),
        featured: z.boolean().optional(),
      })
    )
    .optional(),
  marketingContent: z.record(z.string(), z.unknown()).optional(),
});

const normalizeDomain = (domain: string | null) =>
  domain?.trim().toLowerCase() || null;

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
  if (!roles.isAdmin) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let parsed: z.infer<typeof patchSettingsSchema>;
  try {
    parsed = patchSettingsSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
  }

  const scope = { tenantId: tenant.id, cycleId: activeCycle?.id };
  const changesDomain = parsed.customDomain !== undefined;
  const updated = await whileSchoolAdmin(
    caller,
    scope,
    { changesDomain },
    async (tx, current, saved) => {
      const updates: Partial<typeof tenants.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (parsed.name !== undefined) updates.name = parsed.name.trim();
      if (parsed.shortName !== undefined) updates.shortName = parsed.shortName.trim();
      if (parsed.customDomain !== undefined) {
        const customDomain = normalizeDomain(parsed.customDomain);
        if (customDomain !== normalizeDomain(saved.customDomain)) {
          // Sign-up and sign-in are trusted on this domain, so a school's own admins may
          // see it but not change it.
          if (!current.isSuperAdmin) {
            return NextResponse.json(
              {
                error:
                  "Only a platform super-admin can set, change or clear the custom domain. Nothing was saved.",
              },
              { status: 403 }
            );
          }
          updates.customDomain = customDomain;
        }
      }
      if (parsed.requirePhoneVerification !== undefined) {
        updates.requirePhoneVerification = parsed.requirePhoneVerification;
      }
      if (parsed.theme) {
        updates.theme = { ...saved.theme, ...parsed.theme } as typeof saved.theme;
      }
      if (parsed.colleges) {
        updates.colleges = parsed.colleges;
      }
      if (parsed.marketingContent) {
        updates.marketingContent = {
          ...saved.marketingContent,
          ...parsed.marketingContent,
        } as typeof saved.marketingContent;
      }

      const [row] = await tx
        .update(tenants)
        .set(updates)
        .where(eq(tenants.id, saved.id))
        .returning();
      return row;
    }
  );
  if (updated instanceof NextResponse) return updated;

  return NextResponse.json({ tenant: updated });
}
