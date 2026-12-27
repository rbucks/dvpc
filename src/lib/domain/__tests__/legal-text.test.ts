import { describe, expect, it } from "vitest";
import { openMarks, readBlocks } from "../legal-text";

/** Noon in California on January 5, 2027. */
const NOW = new Date("2027-01-05T20:00:00Z");
const page = (body = "Text.", date = "January 5, 2027") => `# Terms\n\nLast updated: ${date}\n\n${body}\n`;
const marks = (text: string, now = NOW) => openMarks(text, now);

describe("what is still open", () => {
  it("is nothing in a finished text, links included", () => {
    expect(marks(page("See [the rules](/#scoring), [us](mailto:a@b.example) or [them](https://x.example/a)."))).toEqual([]);
  });

  it.each([
    ["[Q8: under 18]", "[Q8: under 18]"],
    ["Prizes. [Q10]", "[Q10]"],
    ["[]", "[]"],
    ["[LEGAL NAME](and more", "[LEGAL NAME]"],
    ["[Q8:\nunder 18]", "[Q8:\nunder 18]"],
    ["[a link](nowhere)", "[a link]"],
    ["[a link](mailto:)", "[a link]"],
    ["See [the\nrules](/#scoring).", "[the\nrules]"],
  ])("finds %j", (body, mark) => {
    expect(marks(page(body))).toEqual([mark]);
  });

  it.each([
    "[Q8](/x)", "[Q8: under 18](/faq)", "[Q8:\nunder 18](/x)", "[LEGAL NAME](/x)", "[the TBD](/x)", "[8](/x)",
  ])("finds the mark %j, although an address follows it", (body) => {
    expect(marks(page(`Text ${body}.`))).toEqual([body.slice(0, body.indexOf("]") + 1)]);
    const parts = readBlocks(`Text ${body}`)[0].lines.flat();
    expect(parts.filter((part) => part.kind === "link")).toEqual([]);
  });

  it.each(["{Q8: under 18}", "<Q8>", "［Q8］", "｛Q8｝", "＜Q8＞", "【Q8】", "〔Q8〕", "「Q8」", "《Q8》", "{Q8:\nunder 18}"])(
    "finds the mark %j in other brackets",
    (body) => expect(marks(page(`Text ${body}.`))).toEqual([body])
  );

  it.each([
    ["Q8: under 18]", ["]", "Q8"]],
    ["[Q8: under 18", ["[", "Q8"]],
    ["[write to us](mailto:TBD@dvc.edu)", ["[write to us]", "TBD"]],
    ["(Q8: under 18)", ["Q8"]],
    ["Prizes: TBD", ["TBD"]],
    ["Prizes: tbd.", ["tbd"]],
    ["Prizes: T.B.D.", ["T.B.D"]],
    ["TODO prizes", ["TODO"]],
    ["The prizes are to be decided.", ["to be decided"]],
    ["We keep it for ??? years", ["???"]],
    ["We keep it for XX years", ["XX"]],
    ["We keep it for ____ years", ["____"]],
    ["We keep it for ... years", ["..."]],
    ["We keep it for … years", ["…"]],
  ])("finds the missing text in %j", (body, found) => {
    expect(marks(page(body))).toEqual(found);
  });

  it.each([
    ["## Prizes\n\n## Contact\n\nUs", 'nothing under "Prizes"'],
    ["## Contact\n\nUs\n\n## Prizes", 'nothing under "Prizes"'],
    ["## Prizes\n\n   \n\n## Contact\n\nUs", 'nothing under "Prizes"'],
    ["##\n\nText", 'heading "##"'],
    ["## Prizes\nText", 'heading "## Prizes"'],
    ["### Prizes\n\nText", 'heading "### Prizes"'],
    ["**Judges.**\n\nText", 'nothing after "Judges."'],
    ["- one\n- \n- three", "an empty line in a list"],
  ])("finds the empty part in %j", (body, found) => {
    expect(marks(page(body))).toEqual([found]);
  });

  it("leaves round brackets, capitals and names in a finished text alone", () => {
    expect(marks(page("We store it only in scrambled (hashed) form.\n\nA PDF at DVC.\n\n**You.** See [your FAQ](/#faq).\n\n- **Vercel** hosts it."))).toEqual([]);
  });

  it.each(["", "January 2027", "January 32, 2027", "February 30, 2027", "Jan 5, 2027", "january 5, 2027", "1/5/2027", "the day of publication",
    "January 6, 2027", "January 5, 2028", "January 5, 2026", "December 25, 2026", "January 5, 2027.", "January 5, 2027 (draft)"])(
    "counts the date %j as missing",
    (date) => expect(marks(page("Text.", date))).toEqual(["date"])
  );

  it("counts a missing date line too", () => {
    expect(marks("# Terms\n\nText.")).toEqual(["date"]);
    expect(marks(page("Text.", "[Q1]"))).toEqual(["[Q1]", "date"]);
  });

  it("takes a date from the moment that day starts in California", () => {
    expect(marks(page(), new Date("2027-01-05T07:59:00Z"))).toEqual(["date"]);
    expect(marks(page(), new Date("2027-01-05T08:00:00Z"))).toEqual([]);
    expect(marks(page(), new Date("2030-06-01T00:00:00Z"))).toEqual([]);
  });

  it("counts a second date line as missing, whatever it says", () => {
    expect(marks(page("Last updated: soon"))).toEqual(["date"]);
    expect(marks(page("Last updated: January 5, 2027"))).toEqual(["date"]);
  });
});

it("reads headings, lists, lines, bold, links and marks", () => {
  expect(readBlocks("\n# A\n\n## B\n\n- one\n- **two** [x](/y)\n\nfirst [Q1]\nsecond\n")).toEqual([
    { kind: "h1", lines: [[{ kind: "text", text: "A" }]] },
    { kind: "h2", lines: [[{ kind: "text", text: "B" }]] },
    {
      kind: "ul",
      lines: [
        [{ kind: "text", text: "one" }],
        [{ kind: "bold", text: "two" }, { kind: "text", text: " " }, { kind: "link", text: "x", href: "/y" }],
      ],
    },
    { kind: "p", lines: [[{ kind: "text", text: "first " }, { kind: "mark", text: "[Q1]" }], [{ kind: "text", text: "second" }]] },
  ]);
});
