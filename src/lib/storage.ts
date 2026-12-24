import {
  BlobAccessError,
  BlobServiceNotAvailable,
  BlobServiceRateLimited,
  BlobStoreNotFoundError,
  BlobStoreSuspendedError,
  del,
  get,
  put,
} from "@vercel/blob";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { validateUploadKeySegments } from "@/lib/domain/uploads";

/*
 * Pitch decks are private. On a deployment they are kept in a private Vercel Blob store,
 * where a file's own link opens nothing. In local development without a store they are kept
 * in .local-uploads. Either way the only link we save or show is /api/uploads/..., which
 * checks who is asking on every request. Setup is described in RUNBOOK.md.
 */

export const LOCAL_UPLOAD_ROOT = path.resolve(process.cwd(), ".local-uploads");

const PRIVATE_STORE_HOST = /\.private\.blob\.vercel-storage\.com$/;

const SET_UP_STORE =
  'Connect a private Blob store to this Vercel project and redeploy (see "Private storage for pitch decks" in RUNBOOK.md).';

/** Deck storage failed. The message is for the server log: it never holds a link or a token. */
export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

/**
 * Local files are allowed only where we are sure this is a developer's machine or a test.
 * Production, preview deployments and anything unrecognised must use the private store.
 */
function localFilesAllowed(): boolean {
  const { NODE_ENV, VERCEL_ENV } = process.env;
  return (
    (NODE_ENV === "development" || NODE_ENV === "test") &&
    (!VERCEL_ENV || VERCEL_ENV === "development")
  );
}

/** How to sign in to the store, or null to use local files. Throws if a deployment has no store. */
function storeCredentials(): { token?: string } | null {
  // The package retries a failing store 10 times by default, which takes minutes.
  process.env.VERCEL_BLOB_RETRIES ??= "2";
  // Set by Vercel when a store is connected. The package then signs in by itself.
  if (process.env.BLOB_STORE_ID) return {};
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) return { token };
  if (localFilesAllowed()) return null;
  throw new StorageError(`No private Blob store is connected. ${SET_UP_STORE}`);
}

/** Describes a Blob failure for the log, without the links or tokens its message may hold. */
function describeFailure(action: string, error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const because = (reason: string) => new StorageError(`Could not ${action} a deck. ${reason}`);
  if (error instanceof BlobAccessError) {
    return because(
      `Blob storage refused our access. Check the store connection (BLOB_STORE_ID, or BLOB_READ_WRITE_TOKEN if you use a token). ${SET_UP_STORE}`
    );
  }
  if (error instanceof BlobStoreNotFoundError || error instanceof BlobStoreSuspendedError) {
    return because(`The connected Blob store does not exist or is suspended. ${SET_UP_STORE}`);
  }
  if (error instanceof BlobServiceNotAvailable || error instanceof BlobServiceRateLimited) {
    return because("Blob storage is not available or is limiting requests. Try again later.");
  }
  const detail = (error instanceof Error ? error.message : "unknown error")
    .replace(/\S*(:\/\/|vercel-storage\.com|vercel_blob_|eyJ)\S*/gi, "[removed]")
    .slice(0, 300);
  return because(
    `Check that the connected store is a private Blob store: a public store cannot hold decks. Storage said: ${detail}`
  );
}

function sanitizeKey(key: string): string {
  return key
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, "_"))
    .join("/");
}

/** Saves a deck and returns its app link. Throws StorageError if it was not saved privately. */
export async function uploadPdfFile(params: {
  key: string;
  buffer: Buffer;
  contentType?: string;
}): Promise<{ url: string; provider: "blob" | "local" }> {
  const safeKey = sanitizeKey(params.key);
  const credentials = storeCredentials();

  if (credentials) {
    const pathname = `${crypto.randomBytes(12).toString("hex")}/${safeKey}`;
    try {
      const saved = await put(pathname, params.buffer, {
        ...credentials,
        access: "private",
        contentType: params.contentType || "application/pdf",
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
      });
      // Vercel documents no error for a private upload to a public store, so check the result.
      if (!PRIVATE_STORE_HOST.test(new URL(saved.url).hostname)) {
        const removed = await del(saved.url, credentials).then(() => true, () => false);
        throw new StorageError(
          `The connected Blob store is public, so a deck was refused. ${
            removed ? "The uploaded copy was deleted." : "The uploaded copy could NOT be deleted: delete it in the Vercel dashboard."
          } ${SET_UP_STORE}`
        );
      }
    } catch (error) {
      throw describeFailure("save", error);
    }
    return { url: `/api/uploads/${pathname}`, provider: "blob" };
  }

  const dest = path.resolve(LOCAL_UPLOAD_ROOT, safeKey);
  if (!dest.startsWith(LOCAL_UPLOAD_ROOT + path.sep)) {
    throw new Error("Invalid upload path");
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, params.buffer);
  return { url: `/api/uploads/${safeKey}`, provider: "local" };
}

/**
 * Reads a saved deck, or returns null if there is none. The caller must check access first.
 * Throws StorageError if storage is missing or fails.
 */
export async function readUpload(
  keySegments: string[]
): Promise<ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null> {
  const checked = validateUploadKeySegments(keySegments, LOCAL_UPLOAD_ROOT);
  if (!checked.ok || !checked.normalizedKey) return null;
  const credentials = storeCredentials();

  if (credentials) {
    try {
      const found = await get(checked.normalizedKey, {
        ...credentials,
        access: "private",
        useCache: false,
      });
      return found?.stream ?? null;
    } catch (error) {
      throw describeFailure("read", error);
    }
  }

  try {
    return new Uint8Array(await fs.readFile(path.resolve(LOCAL_UPLOAD_ROOT, checked.normalizedKey)));
  } catch {
    return null;
  }
}
