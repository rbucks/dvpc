import fs from "fs";
import { expect, it } from "vitest";
import { DEFAULT_4CD_MARKETING_CONTENT } from "@/lib/domain/tenant";

// The names come from the homepage's own data. The seed cannot be imported: it would run.
const seed = fs.readFileSync("src/db/seed.ts", "utf8");
const past = seed.slice(seed.indexOf("const FINALISTS_2026"), seed.indexOf("const TIMELINE_2027"));
const all = (text: string, field: string) =>
  [...text.matchAll(new RegExp(`\\b${field}: "([^"]+)"`, "g"))].map((m) => m[1]);
const names = [
  ...all(past, "teamName"),
  ...all(past, "founders").flatMap((people) => people.split(/, | & /)),
  ...DEFAULT_4CD_MARKETING_CONTENT.pastJudges.map((judge) => judge.name),
  ...seed.split("keynote: {").slice(1).map((block) => all(block, "name")[0]),
];
const plain = (text: string) =>
  text.replaceAll("&amp;", "&").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ");

it.each([
  ["certificates.html", { "Finalist name": 12, "Business name": 12 }],
  ["judge-tent-cards.html", { "Judge name": 5 }],
  ["program.html", { "Business name": 10, "Finalist name": 10, "Judge name": 5, "Keynote speaker name": 1 }],
])("the print page %s has blanks and nobody's name", (file, blanks) => {
  expect(names.length).toBeGreaterThan(30);
  const page = fs.readFileSync(`public/print/${file}`, "utf8");
  expect(names.filter((name) => plain(page).includes(plain(name)))).toEqual([]);
  expect(page).not.toContain("2026");
  for (const [blank, count] of Object.entries(blanks)) expect(page.split(blank).length - 1, blank).toBe(count);
});
