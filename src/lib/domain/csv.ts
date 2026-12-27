/*
 * Every table this site hands out goes through toCsv. Spreadsheets run a cell as a formula
 * when its text begins with one of a few signs, and some skip spaces, quotes or invisible
 * characters first or read the full-width forms of the signs as the plain ones.
 */

/** A sign that starts a formula, after anything a spreadsheet might skip. */
const STARTS_A_FORMULA = /^[\s\p{C}"'`´“”„‘’‚«»]*[=+\-−@]/u;
/** Tabs, line breaks and other control characters are not safe at the start either. */
const STARTS_WITH_CONTROL = /^\p{Cc}/u;

export type CsvValue = string | number | null | undefined;

/**
 * One field. Numbers stay numbers. Text that could run gets an apostrophe in front, which
 * makes a spreadsheet keep it as text, and is otherwise left as it was typed.
 */
export function csvField(value: CsvValue): string {
  if (typeof value === "number") return String(value);
  const typed = value ?? "";
  // NFKC turns the full-width, small and raised forms of the signs into the plain ones.
  const risky = STARTS_WITH_CONTROL.test(typed) || STARTS_A_FORMULA.test(typed.normalize("NFKC"));
  const text = risky ? `'${typed}` : typed;
  return /[",;\t\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The whole file. Excel reads accents correctly only if it begins with a byte order mark. */
export function toCsv(rows: CsvValue[][]): string {
  return `\uFEFF${rows.map((row) => row.map(csvField).join(",")).join("\n")}`;
}
