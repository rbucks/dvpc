import { NextRequest, NextResponse } from "next/server";
import { and, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { applications, screeningAssignments } from "@/db/schema";
import { LOCAL_UPLOAD_ROOT, readLocalUpload } from "@/lib/storage";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import {
  canAccessApplicationDeck,
  validateUploadKeySegments,
} from "@/lib/domain/uploads";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { key } = await context.params;
  const validated = validateUploadKeySegments(key, LOCAL_UPLOAD_ROOT);
  if (!validated.ok || !validated.urlPath) {
    return NextResponse.json(
      { error: validated.error || "Invalid file key" },
      { status: 400 }
    );
  }

  // Locate the application owning this upload path
  const [app] = await db
    .select({
      id: applications.id,
      tenantId: applications.tenantId,
      cycleId: applications.cycleId,
      leadUserId: applications.leadUserId,
      status: applications.status,
      initialDeckUrl: applications.initialDeckUrl,
      finalDeckUrl: applications.finalDeckUrl,
    })
    .from(applications)
    .where(
      or(
        eq(applications.initialDeckUrl, validated.urlPath),
        eq(applications.finalDeckUrl, validated.urlPath)
      )
    )
    .limit(1);

  if (!app) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const deckKind: "initial" | "final" =
    app.finalDeckUrl === validated.urlPath ? "final" : "initial";

  const roles = await getTenantUserRoles(user, app.tenantId, app.cycleId);
  const [assignment] = await db
    .select({ id: screeningAssignments.id })
    .from(screeningAssignments)
    .where(
      and(
        eq(screeningAssignments.applicationId, app.id),
        eq(screeningAssignments.screenerUserId, user.id),
        eq(screeningAssignments.status, "assigned")
      )
    )
    .limit(1);

  const allowed = canAccessApplicationDeck({
    userId: user.id,
    isSuperAdmin: roles.isSuperAdmin,
    isTenantAdmin: roles.isTenantAdmin,
    isCycleAdmin: roles.isAdmin,
    // An assignment outlives the role, so both are needed.
    isAssignedScreener: roles.isScreener && Boolean(assignment),
    isActiveScreener: roles.isScreener,
    isActiveJudge: roles.isJudge,
    deckKind,
    application: {
      leadUserId: app.leadUserId,
      status: app.status,
      finalDeckUrl: app.finalDeckUrl,
    },
  });

  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const file = await readLocalUpload(key);
  if (!file) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
    },
  });
}
