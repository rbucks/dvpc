import fs from "fs/promises";
import path from "path";
import { PDFDocument } from "pdf-lib";
import { POST as startRoute, PUT as localRoute } from "@/app/api/tenants/[tenant]/applications/[id]/deck/route";
import { POST as finishRoute } from "@/app/api/tenants/[tenant]/applications/[id]/deck/finish/route";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import { fromBrowser } from "./fake-blob";
import { BASE, call } from "./helpers";

type User = { cookie: string } | null;
type Params = { tenant: string; id: string };
export type Kind = "initial" | "final";

export async function makePdf(pages = 1): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return new Uint8Array(await doc.save());
}

/** The three steps of an upload, through the real routes. */
export const start = (user: User, params: Params, kind: Kind, filename = "deck.pdf") =>
  call(startRoute, user, params, { body: { kind, filename } });
export async function send(user: User, params: Params, uploadUrl: string, file: Uint8Array<ArrayBuffer>) {
  if (/^https:/.test(uploadUrl)) {
    const res = await fromBrowser(uploadUrl, {
      method: "PUT", body: file, headers: { "x-vercel-blob-access": "private" },
    });
    return { status: res.status, text: await res.text() };
  }
  const search = new URL(uploadUrl, BASE).search;
  return call(localRoute, user, params, { method: "PUT", raw: file, search });
}
export const finish = (user: User, params: Params, uploadId: unknown) =>
  call(finishRoute, user, params, { body: { uploadId } });

/** Starts an upload and sends the file, leaving only the last step. Returns the upload's id. */
export async function sendDeck(user: User, params: Params, kind: Kind, file: Uint8Array<ArrayBuffer>) {
  const { status, json, text } = await start(user, params, kind);
  if (status !== 200) throw new Error(`start ${status}: ${text}`);
  const sent = await send(user, params, json.uploadUrl, file);
  if (sent.status !== 200) throw new Error(`send ${sent.status}: ${sent.text}`);
  return json.uploadId as string;
}

/** The whole upload. Stops at the first step that is refused and returns its answer. */
export async function uploadDeck(user: User, params: Params, kind: Kind, file: Uint8Array<ArrayBuffer>) {
  const started = await start(user, params, kind);
  if (started.status !== 200) return started;
  await send(user, params, started.json.uploadUrl, file);
  return finish(user, params, started.json.uploadId);
}

/** Deletes what one entry left in the local upload folder, which may hold other files. */
export async function removeIncoming(applicationId: string) {
  const dir = path.join(LOCAL_UPLOAD_ROOT, "incoming");
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  for (const f of names.filter((f) => f.startsWith(applicationId))) await fs.rm(path.join(dir, f));
}
