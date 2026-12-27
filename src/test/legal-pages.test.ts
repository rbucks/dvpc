import fs from "fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PrivacyPage, { generateMetadata as privacyMeta } from "@/app/privacy/page";
import TermsPage, { generateMetadata as termsMeta } from "@/app/terms/page";
import { MarketingSite } from "@/components/MarketingSite";
import { openMarks } from "@/lib/domain/legal-text";
import { makeCycle, makeTenant, testState } from "./helpers";

const texts = vi.hoisted(() => ({ PRIVACY: "", TERMS: "" }));
vi.mock("@/content/privacy", () => ({ get PRIVACY() { return texts.PRIVACY; } }));
vi.mock("@/content/terms", () => ({ get TERMS() { return texts.TERMS; } }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push() {}, refresh() {} }),
}));

const real = {
  PRIVACY: (await vi.importActual<{ PRIVACY: string }>("@/content/privacy")).PRIVACY,
  TERMS: (await vi.importActual<{ TERMS: string }>("@/content/terms")).TERMS,
};
/** The real text as it will be once every question is answered. */
const finished = (text: string) =>
  text
    .replace(/^Last updated: .*$/m, "Last updated: December 26, 2026")
    .replace(/\[[^\]]*\](?!\()/g, "Answered.");
const finish = () => Object.assign(texts, { PRIVACY: finished(real.PRIVACY), TERMS: finished(real.TERMS) });

const pages = { privacy: [PrivacyPage, privacyMeta], terms: [TermsPage, termsMeta] } as const;
const MAIN = "www.4cdpitch.com";
const from = (host: string, more = {}) => { testState.requestHeaders = new Headers({ host, ...more }); };
/** The page's HTML, or null for "not found". */
async function open(name: keyof typeof pages, search: { draft?: string } = {}) {
  const [Page, meta] = pages[name];
  const props = { searchParams: Promise.resolve(search) };
  const { title } = await meta(props);
  const html = await Page(props).then(renderToStaticMarkup, (e) => {
    if (!String(e.digest).includes("404")) throw e;
    return null;
  });
  // A page that isn't there must not give itself away in its title.
  expect(Boolean(title)).toBe(html !== null);
  return html;
}
const both = async (search = {}) => [await open("privacy", search), await open("terms", search)];
let ours: Awaited<ReturnType<typeof makeTenant>>;
let other: Awaited<ReturnType<typeof makeTenant>>;
const home = async (tenant = ours) => renderToStaticMarkup(await MarketingSite({ tenant }));
const LINKS = /href="\/(privacy|terms)/;

beforeAll(async () => {
  ours = await makeTenant("4cd", { customDomain: MAIN });
  other = await makeTenant("other", { customDomain: "pitch.other.example" });
  const item = { dateLabel: "Nov 5", subLabel: "", title: "Named", description: "Text" };
  const prizes = [{ rank: "1st", placeLabel: "", amount: "1", title: "First", description: "" }];
  for (const t of [ours, other]) await makeCycle(t.id, { timeline: [item], prizes });
});
beforeEach(() => {
  from(MAIN);
  finish();
});
afterEach(() => vi.unstubAllEnvs());

describe("an unfinished page cannot appear", () => {
  const closed = async () => {
    expect(await both()).toEqual([null, null]);
    expect(await home()).not.toMatch(LINKS);
  };

  it("with the texts as they are now, unless they are finished", async () => {
    Object.assign(texts, real);
    if ([...openMarks(real.PRIVACY), ...openMarks(real.TERMS)].length > 0) return closed();
    expect((await both()).every(Boolean)).toBe(true);
  });

  it.each(["PRIVACY", "TERMS"] as const)("one mark in %s keeps both closed", async (which) => {
    texts[which] += "\n[Q6: law and liability]\n";
    await closed();
  });

  it.each(["[Q8](/x)", "{Q8}", "Prizes: TBD", "## Prizes"])("%j at the end keeps both closed", async (open) => {
    texts.TERMS += `\n${open}\n`;
    await closed();
  });

  it.each(["PRIVACY", "TERMS"] as const)("an open date in %s keeps both closed", async (which) => {
    for (const date of ["[Q1]", "", "January 5, 2999"]) {
      finish();
      texts[which] = texts[which].replace("December 26, 2026", date);
      await closed();
    }
  });

  it("shows both, and the footer links to them, once nothing is open", async () => {
    const [privacy, terms] = await both();
    expect(privacy).toContain("What we collect and why");
    expect(privacy).toContain('href="/terms"');
    expect(terms).toContain('href="/privacy"');
    for (const html of [privacy, terms]) {
      expect(html).toContain("Last updated: December 26, 2026");
      expect(html).toContain("the Contra Costa Community College District");
      expect(html).toContain('href="mailto:rbuckley@dvc.edu"');
      expect(html).not.toMatch(/<mark|legal-draft|draft=1/);
    }
    const page = await home();
    expect(page).toContain('href="/privacy"');
    expect(page).toContain('href="/terms"');
  });

  it("leaving the law section out closes its mark", () => {
    const without = real.TERMS.replace(/\n\[Q6[^\]]*\]\n/, "");
    expect(openMarks(without).filter((m) => m.includes("Q6"))).toEqual([]);
  });
});

describe("a draft", () => {
  beforeEach(() => {
    texts.TERMS += "\n[Q6: law and liability]\n";
  });

  it("shows with its marks on a developer's computer, only when asked for", async () => {
    for (const mode of ["development", "test"]) {
      vi.stubEnv("NODE_ENV", mode);
      expect(await both()).toEqual([null, null]);
      const [privacy, terms] = await both({ draft: "1" });
      expect(terms).toContain("<mark>[Q6: law and liability]</mark>");
      expect(terms).toContain('href="/privacy?draft=1"');
      expect(privacy).toContain("Still open on this page: nothing");
    }
  });

  it.each([
    ["production", "production"], ["production", "preview"], ["production", ""], ["production", "development"],
    ["development", "production"], ["development", "preview"],
  ])("never shows with NODE_ENV %s and VERCEL_ENV %j", async (node, vercel) => {
    vi.stubEnv("NODE_ENV", node);
    vi.stubEnv("VERCEL_ENV", vercel);
    expect(await both({ draft: "1" })).toEqual([null, null]);
  });
});

describe("other schools", () => {
  it.each([
    ["its domain", "pitch.other.example", {}],
    ["its domain with www", "www.pitch.other.example", {}],
    ["its domain through a proxy", MAIN, { "x-forwarded-host": "pitch.other.example" }],
  ])("get no page and no link on %s", async (_what, host, more) => {
    from(host, more);
    expect(await both()).toEqual([null, null]);
    for (const tenant of [other, ours]) expect(await home(tenant)).not.toMatch(LINKS);
  });

  it.each(["mapped.example", "www.mapped.example"])(
    "get none on a host that TENANT_HOST_MAP gives to them as %s",
    async (listed) => {
      vi.stubEnv("TENANT_HOST_MAP", `${listed}=other`);
      for (const host of ["mapped.example", "www.mapped.example"]) {
        from(host);
        expect(await both()).toEqual([null, null]);
        expect(await home()).not.toMatch(LINKS);
      }
    }
  );

  it("get none on a site whose own homepage is another school's", async () => {
    vi.stubEnv("DEFAULT_TENANT_SLUG", "other");
    from("some.example");
    expect(await both()).toEqual([null, null]);
  });

  it("have no link in their pages on the main site either", async () => {
    expect(await home(other)).not.toMatch(LINKS);
    expect(await home(ours)).toMatch(LINKS);
  });
});

it("every link to the homepage leads to a section that is there", async () => {
  const page = await home();
  const anchors = [...(real.PRIVACY + real.TERMS).matchAll(/\]\(\/#([^)]+)\)/g)].map((m) => m[1]);
  expect(new Set(anchors)).toEqual(new Set(["about", "scoring", "timeline", "prizes", "faq"]));
  for (const id of anchors) expect(page).toContain(`id="${id}"`);
  expect(real.PRIVACY + real.TERMS).not.toContain("4cdpitch.com");
});

it("the promotion list is the one in the FAQ", async () => {
  const words = (text: string) => text.replace(/,? and /g, ", ");
  const list = "team or business name, logo, summary, founders' names, college, video link";
  expect(words(real.TERMS)).toContain(list);
  expect(words(fs.readFileSync("src/lib/domain/retired-text.ts", "utf8"))).toContain(list);
});

it("nothing outside the footer names the pages", () => {
  for (const f of ["robots.ts", "robots.txt", "sitemap.ts", "sitemap.xml"]) {
    expect(fs.existsSync(`src/app/${f}`) || fs.existsSync(`public/${f}`)).toBe(false);
  }
});
