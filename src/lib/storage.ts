import { put } from "@vercel/blob";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { validateUploadKeySegments } from "@/lib/domain/uploads";

export const LOCAL_UPLOAD_ROOT = path.resolve(process.cwd(), ".local-uploads");

function sanitizeKey(key: string): string {
  return key
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, "_"))
    .join("/");
}

export async function uploadPdfFile(params: {
  key: string;
  buffer: Buffer;
  contentType?: string;
}): Promise<{ url: string; provider: "blob" | "local" }> {
  const safeKey = sanitizeKey(params.key);
  const contentType = params.contentType || "application/pdf";

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    // Note: @vercel/blob@1.x only supports `access: "public"` (no private/signed mode yet).
    // We combine `addRandomSuffix: true` with a random unguessable prefix segment so URLs
    // cannot be enumerated; if strict private storage is required later, migrate to an
    // S3/R2 bucket or private blob tier behind `/api/uploads/[...key]`.
    const randomToken = crypto.randomBytes(12).toString("hex");
    const blobKey = `${randomToken}/${safeKey}`;
    const result = await put(blobKey, params.buffer, {
      access: "public",
      contentType,
      addRandomSuffix: true,
    });
    return { url: result.url, provider: "blob" };
  }

  const dest = path.resolve(LOCAL_UPLOAD_ROOT, safeKey);
  if (!dest.startsWith(LOCAL_UPLOAD_ROOT + path.sep)) {
    throw new Error("Invalid upload path");
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, params.buffer);
  return { url: `/api/uploads/${safeKey}`, provider: "local" };
}

export async function readLocalUpload(
  keySegments: string[]
): Promise<{ buffer: Buffer; resolvedPath: string; normalizedKey: string } | null> {
  const checked = validateUploadKeySegments(keySegments, LOCAL_UPLOAD_ROOT);
  if (!checked.ok || !checked.normalizedKey) {
    return null;
  }
  const resolved = path.resolve(LOCAL_UPLOAD_ROOT, checked.normalizedKey);
  if (!resolved.startsWith(LOCAL_UPLOAD_ROOT + path.sep)) {
    return null;
  }
  try {
    const buffer = await fs.readFile(resolved);
    return { buffer, resolvedPath: resolved, normalizedKey: checked.normalizedKey };
  } catch {
    return null;
  }
}
