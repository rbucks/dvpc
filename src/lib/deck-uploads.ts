import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, deckUploads } from "@/db/schema";
import { lockApplication } from "@/lib/application-lock";
import {
  getTenantBySlug,
  isDeadlineOpenForCycle,
  isFinalistActionLocked,
  isPhoneVerifiedForTenant,
  type Caller,
  type TenantRow,
} from "@/lib/session";
import { StorageError } from "@/lib/storage";
import type { Tx } from "@/lib/tenant-admins";

/*
 * A deck is uploaded in three steps, because Vercel does not accept a request body as large
 * as a deck:
 *
 *   1. POST .../deck          checks the person and the entry, and gives an upload link
 *   2. the browser sends the file straight to storage
 *   3. POST .../deck/finish   checks both again, checks the file, and attaches it
 *
 * If this person's last deck is still being checked, step 3 waits for that check on the
 * server, so its own time of arrival counts. Only step 3 changes an entry. Nothing the browser says about the file is trusted.
 */

export type DeckKind = "initial" | "final";
type Application = typeof applications.$inferSelect;
type Cycle = typeof cycles.$inferSelect;

const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code && { code }) }, { status });

/** Where the browser sends the file. The id is random and known only to its uploader. */
export const incomingPath = (upload: Pick<typeof deckUploads.$inferSelect, "id" | "applicationId" | "kind">) =>
  `incoming/${upload.applicationId}-${upload.kind}-${upload.id}.pdf`;

/** Finds the entry, or says why this person may not upload a deck to it. */
export async function findOwnApplication(
  { user }: Caller,
  slug: string,
  id: string
): Promise<{ tenant: TenantRow; app: Application; cycle: Cycle } | NextResponse> {
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return refuse(404, "Tenant not found");
  if (!isPhoneVerifiedForTenant(user, tenant)) {
    return refuse(
      403,
      "Verify your phone number before uploading a pitch deck.",
      "PHONE_VERIFICATION_REQUIRED"
    );
  }
  const [found] = await db
    .select({ app: applications, cycle: cycles })
    .from(applications)
    .innerJoin(cycles, eq(cycles.id, applications.cycleId))
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);
  if (!found) return refuse(404, "Application not found");
  if (found.app.leadUserId !== user.id) return refuse(403, "Forbidden");
  return { tenant, ...found };
}

/**
 * Why this deck cannot be uploaded, or null if it can. `at` is when the server received the
 * request: time spent waiting for a check does not make someone miss the deadline.
 */
export function refuseUpload(
  kind: DeckKind,
  app: Application,
  cycle: Cycle,
  at = new Date()
): NextResponse | null {
  if (kind === "initial") {
    return isDeadlineOpenForCycle(cycle, app.deadlineOverrideUntil, at)
      ? null
      : refuse(403, "The deadline for initial deck uploads has passed.");
  }
  if (app.status !== "finalist") {
    return refuse(403, "Final-draft decks can only be uploaded by finalists.");
  }
  return isFinalistActionLocked(cycle.phase)
    ? refuse(403, "Final-draft deck uploads are locked once the live final begins.")
    : null;
}

/** Holds the entry for a change, or says why this person may no longer upload to it. */
export async function lockForUpload(
  tx: Tx,
  { user }: Caller,
  tenantId: string,
  applicationId: string,
  kind: DeckKind,
  at?: Date
): Promise<{ app: Application; cycle: Cycle } | NextResponse> {
  const locked = await lockApplication(tx, tenantId, applicationId);
  if (!locked) return refuse(404, "Application not found");
  if (locked.app.leadUserId !== user.id) return refuse(403, "Forbidden");
  return refuseUpload(kind, locked.app, locked.cycle, at) ?? locked;
}

/** The answer when storage fails. Any other error is a bug and is thrown again. */
export function storageFailed(error: unknown): NextResponse {
  if (!(error instanceof StorageError)) throw error;
  console.error(`[storage] ${error.message}`);
  return refuse(
    503,
    "We couldn't save your deck just now. Your entry hasn't changed. Please try again later, or contact the organizers if it keeps happening.",
    "STORAGE_UNAVAILABLE"
  );
}
