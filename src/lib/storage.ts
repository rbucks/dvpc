import { put } from "@vercel/blob";
import fs from "fs/promises";
import path from "path";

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
    const result = await put(safeKey, params.buffer, {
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
): Promise<{ buffer: Buffer; resolvedPath: string } | null> {
  const safeKey = sanitizeKey(keySegments.join("/"));
  if (!safeKey) return null;
  const resolved = path.resolve(LOCAL_UPLOAD_ROOT, safeKey);
  if (!resolved.startsWith(LOCAL_UPLOAD_ROOT + path.sep)) {
    return null;
  }
  try {
    const buffer = await fs.readFile(resolved);
    return { buffer, resolvedPath: resolved };
  } catch {
    return null;
  }
}
