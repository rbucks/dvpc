import { oneLine } from "./email-html";

export const MAX_SCHOOL_LENGTH = 160;

/** What someone sees when the school they sent is not one of the choices. */
export const SCHOOL_NOT_LISTED =
  "That school isn't on the list. Please choose one from the list and try again.";

/** A school's name as it is stored: one line. Null if it is empty or too long. */
export function cleanSchoolName(raw: string): string | null {
  const name = oneLine(raw);
  return name && name.length <= MAX_SCHOOL_LENGTH ? name : null;
}

/** What a school dropdown shows as chosen. A list of one needs no choosing. */
export function chosenSchool(picked: string, schools: string[]): string {
  if (schools.includes(picked)) return picked;
  return schools.length === 1 ? schools[0] : "";
}
