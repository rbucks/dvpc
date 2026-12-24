import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { communicationLogs } from "@/db/schema";
import { redactLinks } from "@/lib/domain/message-log";
import {
  getActiveCycleForTenant,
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

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  const roles = await getTenantUserRoles(user, tenant.id, activeCycle?.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const logs = await db
    .select()
    .from(communicationLogs)
    .where(eq(communicationLogs.tenantId, tenant.id))
    .orderBy(desc(communicationLogs.createdAt))
    .limit(100);

  // Rows stored by earlier versions can still hold live links.
  return NextResponse.json({
    logs: logs.map((l) => ({
      ...l,
      subject: l.subject && redactLinks(l.subject),
      body: redactLinks(l.body),
      errorMessage: l.errorMessage && redactLinks(l.errorMessage),
    })),
  });
}
