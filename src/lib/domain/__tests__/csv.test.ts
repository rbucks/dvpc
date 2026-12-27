import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { csvField, toCsv } from "../csv";

describe("a field of an exported table", () => {
  it.each([
    "=1+1", "+1", "-1", "@SUM(1)", "\t=1", "\n=1", "\r=1", "\tplain", "\nplain", "  =1", "\u00a0=1", "\u200b=1", "\ufeff=1",
    '"=1', "'=1", '" =1', "“=1", "＝1", "＋1", "－1", "＠A", " ＝1", "﹦1", "−1",
  ])("cannot run: %j", (typed) => {
    const field = csvField(typed);
    const cell = field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field;
    // An apostrophe, then exactly what was typed.
    expect(cell).toBe(`'${typed}`);
  });

  it.each(["Delta Grounds", "7-Eleven", "a=b", "José's Café", "O'Brien", "(925) 555-0142", "#1 Tacos", "", "“Quoted” name", "C++"])(
    "is left alone: %j",
    (typed) => expect(csvField(typed)).toBe(typed)
  );

  it("keeps commas, quotes and line breaks inside one field", () => {
    expect(csvField('Say "hi", then\nleave')).toBe('"Say ""hi"", then\nleave"');
    expect(csvField('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
  });

  it("keeps numbers as numbers, also below zero, and leaves out what is missing", () => {
    expect([12, -3, 0, 1.5, null, undefined].map(csvField)).toEqual(["12", "-3", "0", "1.5", "", ""]);
  });
});

it("a file begins with the mark Excel needs for accents", () => {
  expect(toCsv([["Name", "Size"], ["Café", 2]])).toBe("\uFEFFName,Size\nCafé,2");
});

it("no other file of the app writes a table by itself", () => {
  const root = path.resolve("src");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/test/.test(f));
  const makers = files.filter((f) => /text\/csv|tab-separated|ms-excel|spreadsheetml/.test(readFileSync(path.join(root, f), "utf8")));
  expect(makers).toEqual([path.join("app", "api", "tenants", "[tenant]", "admin", "applications", "route.ts")]);
  for (const f of makers) expect(readFileSync(path.join(root, f), "utf8")).toContain("toCsv(");
});
