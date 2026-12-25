import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { applications, deckUploads } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import {
  findOwnApplication,
  incomingPath,
  lockForUpload,
  refuseUpload,
  storageFailed,
} from "@/lib/deck-uploads";
import {
  MAX_PDF_BYTES,
  validatePdfDeck,
  whenPdfCheckIsFree,
  type NoTurn,
  type PdfValidationResult,
} from "@/lib/domain/pdf";
import { hideDraftAwards } from "@/lib/domain/results";
import { readJson } from "@/lib/request-body";
import { getCaller } from "@/lib/session";
import { deleteUnused, hasArrived, readAtMost, uploadPdfFile } from "@/lib/storage";

export const runtime = "nodejs";

const uploadIsOver = () =>
  NextResponse.json(
    { error: "This upload has expired or was replaced by a newer one. Please choose your deck again." },
    { status: 409 }
  );

/** Step 3 of an upload (see deck-uploads.ts): checks the stored file and attaches it. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const body = (await readJson(req)) as { uploadId?: unknown } | null;
  // Our own clock, once the whole request is here. The deadline is checked against this.
  const receivedAt = new Date();
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, id } = await context.params;
  const found = await findOwnApplication(caller, slug, id);
  if (found instanceof NextResponse) return found;
  const { tenant, app, cycle } = found;

  const [upload] = await db
    .select()
    .from(deckUploads)
    .where(
      and(
        eq(deckUploads.id, typeof body?.uploadId === "string" ? body.uploadId : ""),
        eq(deckUploads.applicationId, app.id),
        eq(deckUploads.userId, caller.user.id),
        gt(deckUploads.expiresAt, receivedAt)
      )
    );
  if (!upload) return uploadIsOver();
  const { kind } = upload;
  const thisUpload = eq(deckUploads.id, upload.id);
  const incoming = incomingPath(upload);

  /** Ends the upload without attaching it. */
  const discard = async (answer: NextResponse) => {
    await db.delete(deckUploads).where(thisUpload);
    await deleteUnused(incoming);
    return answer;
  };

  const refused = refuseUpload(kind, app, cycle, receivedAt);
  if (refused) return discard(refused);

  // The time above counts only for a file that is already here. The store never replaces a
  // file, so what is read after a wait is what had arrived when this request did.
  try {
    if (!(await hasArrived(incoming))) {
      return NextResponse.json(
        { error: "Your deck didn't arrive. Please try again." },
        { status: 409 }
      );
    }
  } catch (error) {
    return storageFailed(error);
  }

  let turn: { value: { file: Buffer; result: PdfValidationResult } | "missing" } | NoTurn;
  try {
    turn = await whenPdfCheckIsFree(caller.user.id, async () => {
      // One byte more than allowed is enough to see that a file is too large.
      const file = await readAtMost(incoming, MAX_PDF_BYTES + 1);
      if (!file) return "missing";
      return { file, result: await validatePdfDeck(file, cycle.maxSlides) };
    });
  } catch (error) {
    return storageFailed(error);
  }
  // The upload is still there in both cases, so the same request can simply be made again.
  if (turn === "own check running") {
    return NextResponse.json(
      { error: "Your last deck is still being checked, so this one is not attached yet. Please wait a minute and try again." },
      { status: 429 }
    );
  }
  if (turn === "busy") {
    return NextResponse.json(
      { error: "We're checking many decks right now. Please try again in a minute." },
      { status: 503 }
    );
  }
  const checked = turn.value;
  // An earlier request used this upload while this one waited.
  if (checked === "missing") return uploadIsOver();
  const { file, result: validation } = checked;
  if (!validation.ok) {
    return discard(NextResponse.json({ error: validation.error }, { status: 400 }));
  }

  // Save the bytes that were just checked, not the stored file: that one could be replaced
  // for as long as its upload link works.
  let saved: Awaited<ReturnType<typeof uploadPdfFile>>;
  try {
    saved = await uploadPdfFile({
      key: `${tenant.slug}/${cycle.slug}/${app.id}-${kind}-${upload.id}.pdf`,
      buffer: file,
    });
  } catch (error) {
    return storageFailed(error);
  }

  let permissionLeft = true;
  const result = await whileSignedIn(caller, async (tx) => {
    const locked = await lockForUpload(tx, caller, tenant.id, app.id, kind, receivedAt);
    // Deleting the permission uses it up, so only one request can ever attach this file.
    const [permission] = await tx.delete(deckUploads).where(thisUpload).returning();
    permissionLeft = false;
    if (locked instanceof NextResponse) return locked;
    if (!permission) return uploadIsOver();
    const [updated] = await tx
      .update(applications)
      .set({
        ...(kind === "initial"
          ? {
              initialDeckUrl: saved.url,
              initialDeckFilename: upload.filename,
              initialDeckSlideCount: validation.pageCount,
            }
          : {
              finalDeckUrl: saved.url,
              finalDeckFilename: upload.filename,
              finalDeckSlideCount: validation.pageCount,
            }),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, app.id))
      .returning();
    return hideDraftAwards(updated, locked.cycle.resultsPublished);
  });
  // While the permission is there the file stays too, or another could take its place.
  if (!permissionLeft) await deleteUnused(incoming);
  if (result instanceof NextResponse) {
    await deleteUnused(saved.url.replace("/api/uploads/", ""));
    return result;
  }

  return NextResponse.json({
    ok: true,
    url: saved.url,
    filename: upload.filename,
    slideCount: validation.pageCount,
    maxSlides: cycle.maxSlides,
    application: result,
  });
}
