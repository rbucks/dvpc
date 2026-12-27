import { createHash } from "crypto";
import fs from "fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => fs.readFileSync(`public/${file}`);
const PAGES = ["slides/index.html", "flyers/flyer-full.html", "flyers/flyer-quarter.html", "flyers/screen-slide.html"];

describe.each(PAGES)("%s", (page) => {
  const html = read(page).toString("utf8");

  it("does not say that the scores decide who advances", () => {
    expect(html).not.toMatch(/blind|highest.scor|\btop (10|ten)\b|teams advance|who gets on stage|make the cut/i);
  });

  it("does not have the dates of 2026", () => {
    expect(html).not.toMatch(/2026|\bNov(ember)?(&nbsp;|\s)(2|6|20)\b/);
  });
});

it("the slides say who chooses the finalists", () => {
  const slides = read("slides/index.html").toString("utf8");
  expect(slides).toContain("The organizers choose the finalists with those scores in view.");
  expect(slides).toContain("all ten start the final at zero");
  // The two scores are separate, so the heading must not sound like a sum.
  expect(slides).toContain('Fifty points in screening. A fresh fifty <span class="ac">on the stage.</span>');
});

// Nothing here can read a picture, so this only knows the three that showed the 2026 dates.
it.each([
  ["4cd-pitch-flyer-full.jpg", "1f3e4e848a5d43a6bcd28c999f4308910f50f10b331086eb3c52bdb24927bf2e"],
  ["4cd-pitch-flyer-quarter.jpg", "623cae477ecf4091348c5b8042c5066f7e080b80b2712fbdf40d35e0584a298e"],
  ["4cd-pitch-screen-slide.png", "9c506da5609f91abbe9135aed6cbdf5b6d898fbc2d7325fd208462de39ebe197"],
])("flyers/%s is not the picture of 2026", (file, old) => {
  expect(createHash("sha256").update(read(`flyers/${file}`)).digest("hex")).not.toBe(old);
});
