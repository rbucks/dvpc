import {
  BlobAccessError,
  BlobNotFoundError,
  BlobServiceNotAvailable,
  BlobServiceRateLimited,
  BlobStoreNotFoundError,
  BlobStoreSuspendedError,
  del,
  get,
  head,
  issueSignedToken,
  presignUrl,
  put,
} from "@vercel/blob";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { MAX_PDF_BYTES } from "@/lib/domain/deck-size";
import { validateUploadKeySegments } from "@/lib/domain/uploads";
import { isLocal } from "@/lib/local";

/*
 * Pitch decks are private. On a deployment they are kept in a private Vercel Blob store,
 * where a file's own link opens nothing. In local development without a store they are kept
 * in .local-uploads. Either way the only link we save or show is /api/uploads/..., which
 * checks who is asking on every request. Setup is described in RUNBOOK.md.
 *
 * A browser sends a new deck straight to the store, under incoming/. Nothing there is ever
 * attached to an entry: the server reads the file, checks it, and saves the bytes it
 * checked under a new name that no browser had permission to write.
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

/** How to sign in to the store, or null to use local files. Throws if a deployment has no store. */
function storeCredentials(): { token?: string } | null {
  // The package retries a failing store 10 times by default, which takes minutes.
  process.env.VERCEL_BLOB_RETRIES ??= "2";
  // Set by Vercel when a store is connected. The package then signs in by itself.
  if (process.env.BLOB_STORE_ID) return {};
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) return { token };
  if (isLocal()) return null;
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

type Credentials = NonNullable<ReturnType<typeof storeCredentials>>;

/** Saves a file, and throws if the store turns out not to be private. */
async function putPrivate(
  pathname: string,
  body: Buffer,
  credentials: Credentials,
  options: { contentType: string; allowOverwrite?: boolean }
) {
  const saved = await put(pathname, body, {
    ...credentials,
    ...options,
    access: "private",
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
}

/**
 * Returns a link with which a browser can send one PDF straight to `pathname`, or null when
 * local files are used. The store enforces the limits below: they are signed into the link.
 * It cannot be used to read, delete or replace anything. A file that is never attached is
 * deleted by the store itself after a day or two.
 */
export async function createUploadLink(pathname: string, validUntil: Date): Promise<string | null> {
  const credentials = storeCredentials();
  if (!credentials) return null;
  const limits = {
    pathname,
    validUntil: validUntil.getTime(),
    allowedContentTypes: ["application/pdf"],
    maximumSizeInBytes: MAX_PDF_BYTES,
  };
  try {
    // A public store must be noticed before a browser sends it a deck. A link does not say
    // which kind of store it is for, so save a small file of our own first.
    await putPrivate("store-check.txt", Buffer.from("This store is private."), credentials, {
      contentType: "text/plain",
      allowOverwrite: true,
    });
    const token = await issueSignedToken({ ...credentials, ...limits, operations: ["put"] });
    const { presignedUrl } = await presignUrl(token, {
      ...limits,
      operation: "put",
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: false,
      ttlDays: 1,
    });
    return presignedUrl;
  } catch (error) {
    throw describeFailure("prepare the upload of", error);
  }
}

/** True on a developer's machine without a store, where the app itself receives decks. */
export function usesLocalFiles(): boolean {
  return (
    isLocal() && !process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN
  );
}

/** Local development only: does the store's part. Returns false if the file already exists. */
export async function receiveLocalUpload(pathname: string, bytes: Uint8Array): Promise<boolean> {
  if (!usesLocalFiles()) throw new Error("Local files are not used here");
  const dest = path.join(LOCAL_UPLOAD_ROOT, sanitizeKey(pathname));
  await fs.mkdir(path.dirname(dest), { recursive: true });
  return fs.writeFile(dest, bytes, { flag: "wx" }).then(
    () => true,
    (error) => {
      if (error.code === "EEXIST") return false;
      throw error;
    }
  );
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
      await putPrivate(pathname, params.buffer, credentials, {
        contentType: params.contentType || "application/pdf",
      });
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
  keySegments: string[],
  abortSignal?: AbortSignal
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
        abortSignal,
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

/** Whether a file a browser sent is in storage. Throws StorageError if storage fails. */
export async function hasArrived(pathname: string): Promise<boolean> {
  const credentials = storeCredentials();
  if (!credentials) {
    return fs.access(path.join(LOCAL_UPLOAD_ROOT, sanitizeKey(pathname))).then(
      () => true,
      () => false
    );
  }
  try {
    await head(pathname, { ...credentials, abortSignal: AbortSignal.timeout(10_000) });
    return true;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return false;
    throw describeFailure("find", error);
  }
}

/** A check holds one of the few places while its file is read, so a stuck read must end. */
const READ_LIMIT_MS = 60_000;

/**
 * Reads a file a browser sent, stopping after `limit` bytes however large it is or claims
 * to be. Returns null if there is none. Throws StorageError if storage is missing, fails
 * or takes over a minute.
 */
export async function readAtMost(pathname: string, limit: number): Promise<Buffer | null> {
  const file = await readUpload(pathname.split("/"), AbortSignal.timeout(READ_LIMIT_MS));
  if (!file) return null;
  if (file instanceof Uint8Array) return Buffer.from(file.subarray(0, limit));
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = file.getReader();
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
    await reader.cancel();
  } catch (error) {
    throw describeFailure("read", error);
  }
  return Buffer.concat(chunks).subarray(0, limit);
}

/** Deletes a file that no entry uses. A failure is logged, because nobody can act on it. */
export async function deleteUnused(pathname: string): Promise<void> {
  try {
    const credentials = storeCredentials();
    if (credentials) await del(pathname, credentials);
    else await fs.rm(path.join(LOCAL_UPLOAD_ROOT, sanitizeKey(pathname)), { force: true });
  } catch (error) {
    console.error(`[storage] ${describeFailure("delete", error).message}`);
  }
}
