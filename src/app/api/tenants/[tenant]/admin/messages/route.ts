import { NextRequest, NextResponse } from "next/server";
import { desc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { communicationLogs } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";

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

  const logs = await db
    .select()
    .from(communicationLogs)
    .where(
      or(
        eq(communicationLogs.tenantId, tenant.id),
        isNull(communicationLogs.tenantId)
      )
    )
    .orderBy(desc(communicationLogs.createdAt))
    .limit(100);

  return NextResponse.json({ logs });
}
