/**
 * Every route that writes reads the whole body with these before it checks who is asking.
 * A sender can keep a body open for minutes, and access can be taken away meanwhile.
 *
 * Nobody has been identified yet at that point, so the size is limited.
 */

const MAX_JSON_BYTES = 1024 * 1024;

/** Returns the body's bytes, or null if it is larger than `limit` or cannot be read. */
async function readBytes(
  req: Request,
  limit: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > limit) return null;
  if (!req.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** The JSON sent, or null if there is none, it is not valid or it is too large. */
export async function readJson(req: Request): Promise<unknown> {
  const bytes = await readBytes(req, MAX_JSON_BYTES);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** The file sent as the body, or null if it is larger than `limit` or cannot be read. */
export const readFile = readBytes;

/** The form sent, or null if it is not a valid form or is larger than `limit` bytes. */
export async function readForm(req: Request, limit: number): Promise<FormData | null> {
  const bytes = await readBytes(req, limit);
  if (!bytes) return null;
  try {
    return await new Response(bytes, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return null;
  }
}
