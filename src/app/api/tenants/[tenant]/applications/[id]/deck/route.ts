import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { deckUploads } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import {
  findOwnApplication,
  incomingPath,
  lockForUpload,
  refuseUpload,
  storageFailed,
} from "@/lib/deck-uploads";
import { MAX_PDF_BYTES } from "@/lib/domain/deck-size";
import { readFile, readJson } from "@/lib/request-body";
import { getCaller } from "@/lib/session";
import { createUploadLink, receiveLocalUpload, usesLocalFiles } from "@/lib/storage";

export const runtime = "nodejs";

type Context = { params: Promise<{ tenant: string; id: string }> };

/** How long the browser has to send the file and ask for it to be attached. */
const UPLOAD_MINUTES = 15;

/** Step 1 of an upload (see deck-uploads.ts): gives permission to send one deck. */
export async function POST(req: NextRequest, context: Context) {
  const body = (await readJson(req)) as { kind?: unknown; filename?: unknown } | null;
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, id } = await context.params;
  const found = await findOwnApplication(caller, slug, id);
  if (found instanceof NextResponse) return found;
  const { tenant, app, cycle } = found;

  // A page opened before this version sends the file itself here, which is not accepted.
  const kind = body?.kind;
  if (kind !== "initial" && kind !== "final") {
    return NextResponse.json(
      { error: "Please reload the page and upload your deck again." },
      { status: 400 }
    );
  }
  const refused = refuseUpload(kind, app, cycle);
  if (refused) return refused;

  const name = typeof body?.filename === "string" && body.filename ? body.filename : "pitch-deck.pdf";
  const upload: typeof deckUploads.$inferSelect = {
    id: randomUUID(),
    applicationId: app.id,
    kind,
    userId: caller.user.id,
    filename: name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-200),
    expiresAt: new Date(Date.now() + UPLOAD_MINUTES * 60_000),
  };
  let link: string | null;
  try {
    link = await createUploadLink(incomingPath(upload), upload.expiresAt);
  } catch (error) {
    return storageFailed(error);
  }

  const refusedNow = await whileSignedIn(caller, async (tx) => {
    const locked = await lockForUpload(tx, caller, tenant.id, app.id, kind);
    if (locked instanceof NextResponse) return locked;
    await tx
      .insert(deckUploads)
      .values(upload)
      .onConflictDoUpdate({ target: [deckUploads.applicationId, deckUploads.kind], set: upload });
    return null;
  });
  if (refusedNow) return refusedNow;

  return NextResponse.json({
    uploadId: upload.id,
    uploadUrl:
      link ?? `/api/tenants/${tenant.slug}/applications/${app.id}/deck?upload=${upload.id}`,
  });
}

/**
 * Step 2, only in local development without a store: receives the file that a deployment
 * sends straight to storage. Everywhere else it does not exist and reads nothing.
 */
export async function PUT(req: NextRequest, context: Context) {
  if (!usesLocalFiles()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const file = await readFile(req, MAX_PDF_BYTES);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const [upload] = await db
    .select()
    .from(deckUploads)
    .where(
      and(
        eq(deckUploads.id, req.nextUrl.searchParams.get("upload") ?? ""),
        eq(deckUploads.applicationId, id),
        eq(deckUploads.userId, caller.user.id),
        gt(deckUploads.expiresAt, new Date())
      )
    );
  if (!upload) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!file) return NextResponse.json({ error: "The file is too large." }, { status: 413 });
  const saved = await receiveLocalUpload(incomingPath(upload), file);
  return saved
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "This file already exists." }, { status: 409 });
}
