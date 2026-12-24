import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles } from "@/db/schema";
import { lockApplication } from "@/lib/application-lock";
import {
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  isDeadlineOpenForCycle,
  isFinalistActionLocked,
  isPhoneVerifiedForTenant,
} from "@/lib/session";
import { MAX_PDF_BYTES, validatePdfDeck } from "@/lib/domain/pdf";
import { whileSignedIn } from "@/lib/access";
import { readForm } from "@/lib/request-body";
import { hideDraftAwards } from "@/lib/domain/results";
import { StorageError, uploadPdfFile } from "@/lib/storage";

export const runtime = "nodejs";

/** Room for the other form fields and the boundaries around the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/** Why this deck cannot be uploaded now, or null if it can. */
function refuseUpload(
  kind: "initial" | "final",
  app: typeof applications.$inferSelect,
  cycle: typeof cycles.$inferSelect
): NextResponse | null {
  if (kind === "initial") {
    if (!isDeadlineOpenForCycle(cycle, app.deadlineOverrideUntil)) {
      return NextResponse.json(
        { error: "The deadline for initial deck uploads has passed." },
        { status: 403 }
      );
    }
  } else {
    if (app.status !== "finalist") {
      return NextResponse.json(
        { error: "Final-draft decks can only be uploaded by finalists." },
        { status: 403 }
      );
    }
    if (isFinalistActionLocked(cycle.phase)) {
      return NextResponse.json(
        {
          error:
            "Final-draft deck uploads are locked once the live final begins.",
        },
        { status: 403 }
      );
    }
  }
  return null;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  // Do not take a file this large from someone who is not signed in. This is only a first
  // check: the one that counts comes after the upload has arrived.
  if (!(await getCurrentUser())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const formData = await readForm(req, MAX_PDF_BYTES + FORM_OVERHEAD_BYTES);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { user } = caller;

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  if (!isPhoneVerifiedForTenant(user, tenant)) {
    return NextResponse.json(
      {
        error: "Verify your phone number before uploading a pitch deck.",
        code: "PHONE_VERIFICATION_REQUIRED",
      },
      { status: 403 }
    );
  }

  const [app] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!app) return NextResponse.json({ error: "Application not found" }, { status: 404 });
  if (app.leadUserId !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .limit(1);
  if (!cycle) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  if (!formData) {
    return NextResponse.json(
      { error: "The upload is incomplete or larger than 20 MB. Please try again." },
      { status: 400 }
    );
  }
  const kind = formData.get("kind") === "final" ? "final" : "initial";
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing PDF file." }, { status: 400 });
  }

  const refused = refuseUpload(kind, app, cycle);
  if (refused) return refused;

  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = await validatePdfDeck(buffer, cycle.maxSlides);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.error, pageCount: validation.pageCount },
      { status: 400 }
    );
  }

  const safeFilename = (file.name || "pitch-deck.pdf").replace(
    /[^a-zA-Z0-9._-]/g,
    "_"
  );
  const key = `${tenant.slug}/${cycle.slug}/${app.id}-${kind}-${Date.now()}.pdf`;
  let uploaded: Awaited<ReturnType<typeof uploadPdfFile>>;
  try {
    uploaded = await uploadPdfFile({ key, buffer, contentType: "application/pdf" });
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
    console.error(`[storage] ${error.message}`);
    return NextResponse.json(
      {
        error:
          "We couldn't save your deck just now. Your entry hasn't changed. Please try again later, or contact the organizers if it keeps happening.",
        code: "STORAGE_UNAVAILABLE",
      },
      { status: 503 }
    );
  }

  const updates =
    kind === "initial"
      ? {
          initialDeckUrl: uploaded.url,
          initialDeckFilename: safeFilename,
          initialDeckSlideCount: validation.pageCount,
          updatedAt: new Date(),
        }
      : {
          finalDeckUrl: uploaded.url,
          finalDeckFilename: safeFilename,
          finalDeckSlideCount: validation.pageCount,
          updatedAt: new Date(),
        };

  // The upload takes time, so check again before attaching the file.
  const result = await whileSignedIn(caller, async (tx) => {
    const locked = await lockApplication(tx, tenant.id, app.id);
    if (!locked) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }
    const refusedNow = refuseUpload(kind, locked.app, locked.cycle);
    if (refusedNow) return refusedNow;
    const [updated] = await tx
      .update(applications)
      .set(updates)
      .where(eq(applications.id, app.id))
      .returning();
    return hideDraftAwards(updated, locked.cycle.resultsPublished);
  });
  if (result instanceof NextResponse) return result;

  return NextResponse.json({
    ok: true,
    url: uploaded.url,
    filename: safeFilename,
    slideCount: validation.pageCount,
    maxSlides: cycle.maxSlides,
    application: result,
  });
}
