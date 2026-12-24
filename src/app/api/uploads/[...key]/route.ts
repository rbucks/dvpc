import { NextRequest, NextResponse } from "next/server";
import { and, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { applications, screeningAssignments } from "@/db/schema";
import { LOCAL_UPLOAD_ROOT, StorageError, readUpload } from "@/lib/storage";
import { recusedEntries } from "@/lib/recusals";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import {
  canAccessApplicationDeck,
  validateUploadKeySegments,
} from "@/lib/domain/uploads";

export const runtime = "nodejs";

// Nothing may keep a copy, so that every request comes back here and is checked again.
const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

const refuse = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: HEADERS });

/**
 * Always answers with the whole file after checking access. It sends no ETag and ignores
 * conditional and range headers, so neither can be used to skip the check.
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return refuse(401, "Unauthorized");
  }

  const { key } = await context.params;
  const validated = validateUploadKeySegments(key, LOCAL_UPLOAD_ROOT);
  if (!validated.ok || !validated.urlPath) {
    return refuse(400, validated.error || "Invalid file key");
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
    return refuse(404, "File not found");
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
    hasRecused: (await recusedEntries(user.id, app.cycleId)).has(app.id),
    deckKind,
    application: {
      leadUserId: app.leadUserId,
      status: app.status,
      finalDeckUrl: app.finalDeckUrl,
    },
  });

  if (!allowed) {
    return refuse(403, "Forbidden");
  }

  let file: Awaited<ReturnType<typeof readUpload>>;
  try {
    file = await readUpload(key);
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    console.error(`[storage] ${error.message}`);
    return refuse(503, "We couldn't open this deck just now. Please try again later.");
  }
  if (!file) return refuse(404, "File not found");

  return new NextResponse(file, {
    status: 200,
    headers: {
      ...HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
    },
  });
}
