/*
 * The small part of Markdown that src/content/privacy.ts and terms.ts use: "# " and "## "
 * headings, "- " lists, **bold** and [links](/address). An empty line ends a paragraph, and
 * a new line inside one stays a new line.
 */

const LINK = /\[([^[\]\n]+)\]\((\/[^()\s]*|https:\/\/[^()\s]+|mailto:[^()\s]+@[^()\s]+)\)/;
const DATE = /^Last updated: ([A-Z][a-z]+ \d{1,2}, \d{4})$/;
/** Words that stand for a missing text: "Q8", "TBD", "to be decided", "???", "XX", "...". */
const PLACEHOLDER =
  /\bQ\d+\b|\b(?:TBD|TBA|TBC|TODO|FIXME|placeholder|lorem ipsum)\b|\bT\.B\.[ACD]\b|\bto be (?:decided|determined|confirmed|announced|added|defined|written)\b|\bX{2,}\b|\?{2,}|_{2,}|\.{3,}|…/i;
const OPEN = "[{<［｛＜【〔〖「『〈《";
const CLOSE = "]}>］｝＞】〕〗」』〉》";
const inSet = (chars: string) => chars.replace(/[[\]]/g, "\\$&");
/** Text in any bracket but a round one, over several lines too. Or one bracket alone. */
const BRACKETS = new RegExp(
  `[${inSet(OPEN)}][^${inSet(OPEN + CLOSE)}]*[${inSet(CLOSE)}]|[${inSet(OPEN + CLOSE)}]`,
  "g"
);
/** The texts were written on this day, so a page cannot carry an earlier one. */
const WRITTEN = "2026-12-26";

/**
 * A link, unless its words look like a mark: a mark can stand right before an address in
 * round brackets. Words without a small letter, like "LEGAL NAME", count as a mark too.
 */
function readLink(part: string): { text: string; href: string } | null {
  const [, text, href] = part.match(LINK) ?? [];
  const mark = !text || !/[a-z]/.test(text) || PLACEHOLDER.test(`${text} ${href}`);
  return mark ? null : { text, href };
}

/**
 * What is still open in a text. Empty only when the page may be shown. When in doubt it
 * finds too much: a page that stays closed is noticed, an unfinished one that opens is not.
 */
export function openMarks(text: string, now = new Date()): string[] {
  const rest = text.replace(new RegExp(LINK, "g"), (part) =>
    readLink(part) ? "link" : part
  );
  const words = rest.replace(BRACKETS, " ");
  return [
    ...(rest.match(BRACKETS) ?? []),
    ...(words.match(new RegExp(PLACEHOLDER, "gi")) ?? []),
    ...emptyParts(text),
    ...(hasDate(text, now) ? [] : ["date"]),
  ];
}

/** Headings without a text, points without words, and headings that are not read as one. */
function emptyParts(text: string): string[] {
  const blocks = readBlocks(text);
  const words = (line: Inline[]) => line.map((part) => part.text).join("").trim();
  return blocks.flatMap((block, i) => {
    const first = words(block.lines[0]);
    const next = blocks[i + 1]?.kind;
    if (block.kind === "h2" && (!first || !next || next === "h1" || next === "h2")) {
      return [`nothing under "${first}"`];
    }
    if (block.lines.some((line) => /^#/.test(words(line)))) return [`heading "${first}"`];
    if (block.lines.some((line) => /^-?$/.test(words(line)))) return ["an empty line in a list"];
    // A bold label like "**Judges.**" with nothing after it.
    const bold = block.kind !== "h1" && block.lines.length === 1 && block.lines[0].length === 1;
    return bold && block.lines[0][0].kind === "bold" ? [`nothing after "${first}"`] : [];
  });
}

/** One "Last updated" line, with a real day that has come in California. */
function hasDate(text: string, now: Date): boolean {
  const lines = text.split("\n").filter((line) => /last updated/i.test(line));
  const date = lines.length === 1 ? lines[0].match(DATE)?.[1] : undefined;
  if (!date) return false;
  const read = new Date(`${date} 12:00 UTC`);
  if (Number.isNaN(read.getTime())) return false;
  const written = read.toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
  const day = read.toISOString().slice(0, 10);
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  return written === date && day >= WRITTEN && day <= today;
}

export type Inline =
  | { kind: "text" | "bold" | "mark"; text: string }
  | { kind: "link"; text: string; href: string };

export type Block = { kind: "h1" | "h2" | "p" | "ul"; lines: Inline[][] };

function inline(line: string): Inline[] {
  return line
    .split(/(\[[^[\]]+\]\([^()\s]*\)|\*\*[^*]+\*\*|\[[^[\]]*\])/)
    .filter(Boolean)
    .map((part): Inline => {
      const link = readLink(part);
      if (link) return { kind: "link", ...link };
      if (/^\*\*.+\*\*$/.test(part)) return { kind: "bold", text: part.slice(2, -2) };
      return { kind: part.startsWith("[") ? "mark" : "text", text: part };
    });
}

export function readBlocks(text: string): Block[] {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((block): Block => {
      const heading = block.match(/^(##?) (.*)$/);
      if (heading) return { kind: heading[1] === "#" ? "h1" : "h2", lines: [inline(heading[2])] };
      const lines = block.split("\n");
      return lines.every((l) => l.startsWith("- "))
        ? { kind: "ul", lines: lines.map((l) => inline(l.slice(2))) }
        : { kind: "p", lines: lines.map(inline) };
    });
}
