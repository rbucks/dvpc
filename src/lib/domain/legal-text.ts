/*
 * The small part of Markdown that src/content/privacy.ts and terms.ts use: "# " and "## "
 * headings, "- " lists, **bold** and [links](/address). An empty line ends a paragraph, and
 * a new line inside one stays a new line.
 */

const LINK = /\[([^[\]]+)\]\(((?:\/|https:\/\/|mailto:)[^()\s]*)\)/;
const DATE = /^Last updated: ([A-Z][a-z]+ \d{1,2}, \d{4})$/m;

/** What is still open in a text. Empty only when the page may be shown. */
export function openMarks(text: string): string[] {
  const rest = text.replace(new RegExp(LINK, "g"), "");
  // A single bracket counts too: it is a mark that was only partly removed.
  const marks: string[] = rest.match(/\[[^[\]]*\]|[[\]]/g) ?? [];
  const date = text.match(DATE)?.[1];
  return isRealDate(date) ? marks : [...marks, "date"];
}

function isRealDate(date: string | undefined): boolean {
  if (!date) return false;
  const read = new Date(`${date} 12:00 UTC`);
  if (Number.isNaN(read.getTime())) return false;
  const written = read.toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
  return written === date;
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
      const link = part.match(LINK);
      if (link) return { kind: "link", text: link[1], href: link[2] };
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
