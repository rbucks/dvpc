import path from "path";
import type { ApplicationStatus } from "@/db/schema";

export interface ValidateUploadKeyResult {
  ok: boolean;
  normalizedKey?: string;
  urlPath?: string;
  error?: string;
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Strictly validates raw URL key segments for `/api/uploads/[...key]`.
 * Unlike sanitizing/stripping, any traversal attempt (`..`, `.`, slashes,
 * backslashes, encoded traversal, null bytes, or normalized root escape) is rejected.
 */
export function validateUploadKeySegments(
  segments: string[],
  rootDir: string
): ValidateUploadKeyResult {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { ok: false, error: "Missing file key." };
  }

  const cleaned: string[] = [];
  for (const raw of segments) {
    if (typeof raw !== "string" || raw.length === 0) {
      return { ok: false, error: "Invalid file key segment." };
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return { ok: false, error: "Malformed file key encoding." };
    }

    if (
      decoded.includes("\0") ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("..") ||
      !SAFE_SEGMENT_RE.test(decoded)
    ) {
      return { ok: false, error: "Invalid file path." };
    }
    cleaned.push(decoded);
  }

  const normalizedKey = cleaned.join("/");
  const resolvedRoot = path.resolve(rootDir);
  const resolvedPath = path.resolve(resolvedRoot, normalizedKey);

  if (!resolvedPath.startsWith(resolvedRoot + path.sep)) {
    return { ok: false, error: "Path escapes upload root." };
  }

  return {
    ok: true,
    normalizedKey,
    urlPath: `/api/uploads/${normalizedKey}`,
  };
}

export interface DeckAccessInput {
  userId: string;
  isSuperAdmin: boolean;
  isTenantAdmin: boolean;
  isCycleAdmin: boolean;
  isAssignedScreener: boolean;
  isActiveScreener: boolean;
  isActiveJudge: boolean;
  /** The person stepped back from this entry, as a screener or a judge. */
  hasRecused: boolean;
  deckKind: "initial" | "final";
  application: {
    leadUserId: string;
    status: ApplicationStatus | string;
    finalDeckUrl?: string | null;
  };
}

/**
 * Determines whether a signed-in user is authorized to read an application PDF deck.
 * Access is granted ONLY to:
 *  - the lead applicant (`application.leadUserId === userId`)
 *  - tenant admin or platform super-admin for the application's tenant
 *  - a screener assigned to that application (or active screener in the cycle for initial decks)
 *  - an active judge in the cycle for a finalist's final deck (or initial deck fallback when no final deck exists)
 * A screener or judge who recused themselves from the application cannot open its decks.
 */
export function canAccessApplicationDeck(input: DeckAccessInput): boolean {
  const {
    userId,
    isSuperAdmin,
    isTenantAdmin,
    isCycleAdmin,
    isAssignedScreener,
    isActiveScreener,
    isActiveJudge,
    hasRecused,
    deckKind,
    application,
  } = input;

  if (application.leadUserId === userId) {
    return true;
  }

  if (isSuperAdmin || isTenantAdmin || isCycleAdmin) {
    return true;
  }

  if (hasRecused) {
    return false;
  }

  if (deckKind === "initial") {
    if (isAssignedScreener || isActiveScreener) {
      return true;
    }
    // Judges may fall back to a finalist's initial deck only if no final deck was uploaded.
    if (
      isActiveJudge &&
      application.status === "finalist" &&
      !application.finalDeckUrl
    ) {
      return true;
    }
    return false;
  }

  // deckKind === "final"
  if (isAssignedScreener) {
    return true;
  }
  if (isActiveJudge && application.status === "finalist") {
    return true;
  }

  return false;
}
