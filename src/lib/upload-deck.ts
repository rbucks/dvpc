import { MAX_PDF_BYTES } from "@/lib/domain/deck-size";

export type DeckUploadResult =
  | { ok: true; url: string; filename: string; slideCount: number }
  /** `canRetry`: the same file may work if it is simply sent again. */
  | { ok: false; error: string; canRetry: boolean };

const NOT_SENT =
  "Your deck didn't upload, so nothing has changed. Check your connection and try again.";
const NOT_CONFIRMED =
  "We lost the connection before your deck was confirmed. Reload the page to see which deck is saved, and upload it again if it isn't the new one.";

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, data: await res.json() };
};

const refused = ({ status, data }: Awaited<ReturnType<typeof post>>): DeckUploadResult => ({
  ok: false,
  error: data.error ?? NOT_SENT,
  // 409: the upload expired or didn't arrive. 429: this person's last deck is still being
  // checked. 503: storage is not working right now.
  canRetry: status === 409 || status === 429 || status >= 500,
});

/**
 * Uploads a deck from the browser: asks for permission, sends the file straight to storage,
 * then asks the server to check and attach it. The entry changes only in the last step.
 */
export async function uploadDeck(
  tenantSlug: string,
  applicationId: string,
  kind: "initial" | "final",
  file: File
): Promise<DeckUploadResult> {
  if (file.size > MAX_PDF_BYTES) {
    return {
      ok: false,
      error: "PDF file exceeds the 20 MB size limit. Please compress images and try again.",
      canRetry: false,
    };
  }
  const deck = `/api/tenants/${tenantSlug}/applications/${applicationId}/deck`;
  let uploadId: string;
  try {
    const start = await post(deck, { kind, filename: file.name });
    if (!start.ok) return refused(start);
    uploadId = start.data.uploadId;
    const sent = await fetch(start.data.uploadUrl, {
      method: "PUT",
      headers: { "x-vercel-blob-access": "private" },
      body: file,
    });
    if (!sent.ok) return { ok: false, error: NOT_SENT, canRetry: true };
  } catch {
    return { ok: false, error: NOT_SENT, canRetry: true };
  }
  try {
    const finish = await post(`${deck}/finish`, { uploadId });
    return finish.ok ? finish.data : refused(finish);
  } catch {
    return { ok: false, error: NOT_CONFIRMED, canRetry: false };
  }
}
