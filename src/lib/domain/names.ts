import { oneLine } from "./email-html";

export const MAX_NAME_LENGTH = 120;

/** A person's name as it is stored: one line. Null if it is too long. */
export function cleanName(raw: string): string | null {
  const name = oneLine(raw);
  return name.length <= MAX_NAME_LENGTH ? name : null;
}
