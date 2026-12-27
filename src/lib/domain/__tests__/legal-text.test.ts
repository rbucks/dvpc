import { describe, expect, it } from "vitest";
import { openMarks, readBlocks } from "../legal-text";

const page = (body = "", date = "January 5, 2027") => `# Terms\n\nLast updated: ${date}\n\n${body}\n`;

describe("what is still open", () => {
  it("is nothing in a finished text, links included", () => {
    expect(openMarks(page("See [the rules](/#scoring), [us](mailto:a@b.example) or [them](https://x.example/a)."))).toEqual([]);
  });

  it.each([
    ["[Q8: under 18]", "[Q8: under 18]"],
    ["Prizes. [Q10]", "[Q10]"],
    ["[]", "[]"],
    ["[LEGAL NAME](and more", "[LEGAL NAME]"],
    ["Q8: under 18]", "]"],
    ["[Q8: under 18", "["],
    ["[Q8:\nunder 18]", "[Q8:\nunder 18]"],
    ["[a link](nowhere)", "[a link]"],
  ])("finds %j", (body, mark) => {
    expect(openMarks(page(body))).toEqual([mark]);
  });

  it.each(["", "January 2027", "January 32, 2027", "February 30, 2027", "Jan 5, 2027", "january 5, 2027", "1/5/2027", "the day of publication"])(
    "counts the date %j as missing",
    (date) => expect(openMarks(page("", date))).toEqual(["date"])
  );

  it("counts a missing date line too", () => {
    expect(openMarks("# Terms\n\nText.")).toEqual(["date"]);
    expect(openMarks(page("", "[Q1]"))).toEqual(["[Q1]", "date"]);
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
