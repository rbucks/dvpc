import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  applicationMembers,
  user as userTable,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";

export const runtime = "nodejs";

function escapeCsv(v: unknown): string {
  const str = String(v ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ applications: [] });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rows = await db
    .select({
      application: applications,
      leadName: userTable.name,
      leadEmail: userTable.email,
      leadPhone: userTable.phoneNumber,
      leadPhoneVerified: userTable.phoneNumberVerified,
    })
    .from(applications)
    .innerJoin(userTable, eq(applications.leadUserId, userTable.id))
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.cycleId, cycle.id)
      )
    )
    .orderBy(desc(applications.updatedAt));

  const enriched = await Promise.all(
    rows.map(async (r) => {
      const members = await db
        .select()
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, r.application.id));
      return {
        ...r.application,
        leadName: r.leadName,
        leadEmail: r.leadEmail,
        leadPhone: r.leadPhone,
        leadPhoneVerified: r.leadPhoneVerified,
        members,
      };
    })
  );

  if (req.nextUrl.searchParams.get("format") === "csv") {
    const header = [
      "ID",
      "Business Name",
      "Status",
      "Lead Name",
      "Lead Email",
      "Lead Phone",
      "Phone Verified",
      "College",
      "Enrollment Type",
      "Team Size",
      "Team Members",
      "Slides",
      "Deck URL",
      "Submitted At",
      "Summary",
    ];
    const lines = [header.join(",")];
    for (const a of enriched) {
      const deck = a.finalDeckUrl || a.initialDeckUrl;
      lines.push(
        [
          a.id,
          a.businessName,
          a.status,
          a.leadName,
          a.leadEmail,
          a.leadPhone ?? "",
          a.leadPhoneVerified ? "Yes" : "No",
          a.college,
          a.enrollmentType,
          a.members.length,
          a.members.map((m) => `${m.fullName} <${m.email}>`).join("; "),
          a.initialDeckSlideCount ?? "",
          // A spreadsheet needs the full address. Opening it still requires signing in.
          deck ? new URL(deck, req.nextUrl.origin).href : a.externalDeckUrl || "",
          a.submittedAt ? new Date(a.submittedAt).toISOString() : "",
          a.summary,
        ]
          .map(escapeCsv)
          .join(",")
      );
    }
    return new NextResponse(lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${tenant.slug}-${cycle.slug}-applications.csv"`,
      },
    });
  }

  return NextResponse.json({ applications: enriched, cycle });
}
