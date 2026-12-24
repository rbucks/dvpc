export type ParseDateResult =
  | { ok: true; value: Date | null }
  | { ok: false; error: string };

/**
 * Parses an optional ISO or datetime-local string into a Date or null.
 * Empty/nullish strings clear the date (`null`); invalid strings fail cleanly.
 */
export function parseOptionalDateInput(
  raw?: string | null,
  fieldLabel = "Date"
): ParseDateResult {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, error: `${fieldLabel} must be a valid date/time.` };
  }
  return { ok: true, value: parsed };
}

export interface CycleDateFields {
  opensAt?: Date | null;
  deadlineAt?: Date | null;
  finalistsAnnouncedAt?: Date | null;
  finalEventAt?: Date | null;
}

/**
 * Validates chronological ordering of competition cycle milestone dates when provided.
 */
export function validateCycleDates(
  dates: CycleDateFields
): { ok: true } | { ok: false; error: string } {
  const { opensAt, deadlineAt, finalistsAnnouncedAt, finalEventAt } = dates;

  if (opensAt && deadlineAt && opensAt.getTime() >= deadlineAt.getTime()) {
    return {
      ok: false,
      error: "Applications open date must be earlier than the application deadline.",
    };
  }
  if (
    deadlineAt &&
    finalistsAnnouncedAt &&
    deadlineAt.getTime() > finalistsAnnouncedAt.getTime()
  ) {
    return {
      ok: false,
      error:
        "Finalists announcement date cannot be earlier than the application deadline.",
    };
  }
  if (
    finalistsAnnouncedAt &&
    finalEventAt &&
    finalistsAnnouncedAt.getTime() > finalEventAt.getTime()
  ) {
    return {
      ok: false,
      error:
        "Live final event date cannot be earlier than the finalists announcement date.",
    };
  }
  if (deadlineAt && finalEventAt && deadlineAt.getTime() > finalEventAt.getTime()) {
    return {
      ok: false,
      error: "Live final event date cannot be earlier than the application deadline.",
    };
  }

  return { ok: true };
}

export function validateDeadlineOverrideInput(
  raw: string | null | undefined
): ParseDateResult {
  return parseOptionalDateInput(raw, "Deadline override");
}

/**
 * Pure immutable helper to move an item up or down in a pitch order ID array.
 */
export function reorderPitchOrder(
  ids: string[],
  index: number,
  direction: "up" | "down"
): string[] {
  if (index < 0 || index >= ids.length) return [...ids];
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= ids.length) return [...ids];
  const next = [...ids];
  const temp = next[targetIndex];
  next[targetIndex] = next[index];
  next[index] = temp;
  return next;
}

/**
 * Sorts finalists deterministically by pitchOrder (ascending, nulls last), then businessName.
 */
export function sortByPitchOrder<
  T extends { id: string; pitchOrder?: number | null; businessName: string },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ao = a.pitchOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.pitchOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.businessName.localeCompare(b.businessName);
  });
}

/**
 * Sorts alternate entries by alternateOrder (ascending, nulls last), then businessName.
 */
export function sortAlternatesByOrder<
  T extends { id: string; alternateOrder?: number | null; businessName: string },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ao = a.alternateOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.alternateOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.businessName.localeCompare(b.businessName);
  });
}

/**
 * Computes the next available alternate waitlist order number (1-indexed).
 */
export function nextAlternateOrder(
  alternates: { alternateOrder?: number | null }[]
): number {
  let maxOrder = 0;
  for (const a of alternates) {
    if (typeof a.alternateOrder === "number" && a.alternateOrder > maxOrder) {
      maxOrder = a.alternateOrder;
    }
  }
  return maxOrder + 1;
}

/**
 * Formats an ISO timestamp for an HTML `<input type="datetime-local" />` value in local time.
 */
export function isoToDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}
