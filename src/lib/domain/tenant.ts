export const RESERVED_TENANT_SLUGS = new Set([
  "api",
  "admin",
  "apply",
  "dashboard",
  "screen",
  "judge",
  "vote",
  "login",
  "signup",
  "forgot-password",
  "reset-password",
  "account",
  "verify-phone",
  "invite",
  "platform",
  "assets",
  "slides",
  "flyers",
  "print",
  "static",
  "public",
  "favicon",
  "robots",
  "sitemap",
  "_next",
]);

export const SHORTHAND_PORTAL_PATHS = new Set([
  "/apply",
  "/dashboard",
  "/screen",
  "/judge",
  "/vote",
  "/admin",
]);

export function isValidTenantSlug(slug: string): boolean {
  if (!slug || RESERVED_TENANT_SLUGS.has(slug)) return false;
  return /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug);
}

/**
 * Extracts a tenant slug from an internal path like `/sample-college/apply`
 * or query string like `tenant=sample-college`. Returns null when unscoped.
 */
export function extractTenantSlugFromNextUrl(
  nextUrl?: string | null
): string | null {
  if (typeof nextUrl !== "string") return null;
  const trimmed = nextUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  const [pathPart, queryPart] = trimmed.split("?");
  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    const explicit = params.get("tenant")?.trim().toLowerCase();
    if (explicit && isValidTenantSlug(explicit)) return explicit;
  }
  const first = pathPart.split("/").filter(Boolean)[0]?.toLowerCase();
  if (first && isValidTenantSlug(first)) {
    return first;
  }
  return null;
}

/**
 * Parses an optional `TENANT_HOST_MAP` env var (`host1=slug1,host2=slug2`)
 * for instant Edge-middleware host-to-tenant routing.
 */
export function parseTenantHostMap(
  envValue?: string | null
): Record<string, string> {
  const map: Record<string, string> = {};
  if (!envValue) return map;
  for (const entry of envValue.split(",")) {
    const [rawHost, rawSlug] = entry.split("=");
    if (!rawHost || !rawSlug) continue;
    const host = rawHost.trim().toLowerCase().split(":")[0];
    const slug = rawSlug.trim().toLowerCase();
    if (host && isValidTenantSlug(slug)) {
      map[host] = slug;
      const bare = host.startsWith("www.") ? host.slice(4) : host;
      if (bare !== host) map[bare] = slug;
    }
  }
  return map;
}

export type ShorthandRedirectDecision =
  | { action: "next" }
  | { action: "redirect"; pathname: string }
  | { action: "rewrite_resolver"; targetPath: string };

/**
 * Edge-safe host-aware routing decision for shorthand portal paths (`/apply`, `/dashboard`, etc.).
 * - Non-shorthand paths pass through untouched.
 * - Hosts explicitly listed in `hostMap` redirect immediately on the Edge.
 * - All other hosts (including custom domains registered dynamically in Postgres) rewrite
 *   to `/api/tenant-redirect` so Node runtime resolves the custom domain from Postgres
 *   (falling back to `defaultSlug` when unscoped).
 */
export function resolveShorthandRedirect(params: {
  pathname: string;
  host?: string | null;
  hostMap?: Record<string, string>;
}): ShorthandRedirectDecision {
  const { pathname, host, hostMap } = params;
  if (!SHORTHAND_PORTAL_PATHS.has(pathname)) {
    return { action: "next" };
  }

  if (host && hostMap) {
    const cleanHost = host.split(":")[0].toLowerCase().trim();
    const bare = cleanHost.startsWith("www.") ? cleanHost.slice(4) : cleanHost;
    const mappedSlug = hostMap[cleanHost] || hostMap[bare];
    if (mappedSlug && isValidTenantSlug(mappedSlug)) {
      return { action: "redirect", pathname: `/${mappedSlug}${pathname}` };
    }
  }

  return { action: "rewrite_resolver", targetPath: pathname };
}

export interface TenantHostEntry {
  slug: string;
  customDomain: string | null;
}

export function matchTenantSlugByCustomDomain(
  hostHeader: string | null | undefined,
  tenants: TenantHostEntry[]
): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.split(":")[0].toLowerCase().trim();
  const bare = host.startsWith("www.") ? host.slice(4) : host;
  for (const t of tenants) {
    if (!t.customDomain) continue;
    const d = t.customDomain.toLowerCase().trim();
    const dBare = d.startsWith("www.") ? d.slice(4) : d;
    if (host === d || bare === dBare) {
      return t.slug;
    }
  }
  return null;
}

export function resolveTenantSlugFromHost(
  hostHeader: string | null | undefined,
  tenants: TenantHostEntry[],
  defaultSlug = "4cd"
): string | null {
  if (!hostHeader) return defaultSlug;
  const matched = matchTenantSlugByCustomDomain(hostHeader, tenants);
  if (matched) return matched;
  return defaultSlug;
}

export interface TenantTheme {
  primary: string;
  primaryDeep: string;
  accentLight: string;
  accentSoft: string;
  secondary: string;
  secondaryDeep: string;
  secondaryLight: string;
  secondarySoft: string;
  paper: string;
  bone: string;
  ink: string;
  ink2: string;
  ink3: string;
  logoUrl: string;
  logoLightUrl: string;
  logoNavyUrl: string;
  faviconUrl: string;
}

export interface TenantCollege {
  name: string;
  campus?: string;
  featured?: boolean;
}

export interface TenantFaqItem {
  question: string;
  answer: string;
  flyerLinks?: boolean;
}

export interface TenantResourceItem {
  title: string;
  description: string;
  url: string;
  ctaLabel: string;
}

export interface TenantGalleryItem {
  src800: string;
  srcFull: string;
  srcJpg: string;
  alt: string;
  captionTitle: string;
  captionBody: string;
  width: number;
  height: number;
  group: string;
  groupNote: string;
  objectPosition?: string;
}

export interface TenantMarketingContent {
  districtBarPrefix: string;
  districtBarName: string;
  districtBarShort: string;
  districtColleges: string[];
  heroEyebrowSuffix: string;
  heroTitleTop: string;
  heroTitleAccent: string;
  heroLede: string;
  aboutHeading: string;
  aboutLead: string;
  aboutParagraphs: string[];
  enrollmentChips: { label: string; featured?: boolean }[];
  roomHeading: string;
  valleyBig: string;
  valleyPlaces: string;
  valleyBody: string[];
  kindsHeading: string;
  kindsBody: string;
  mainStreetLabel: string;
  mainStreetItems: string[];
  techLabel: string;
  techItems: string[];
  communityHeading: string;
  communityBody: string;
  communityBullets: string[];
  discordUrl: string;
  weeklyZoomUrl: string;
  weeklyZoomLabel: string;
  weeklyZoomNote: string;
  deckTemplateUrl: string;
  deckTemplateNote: string;
  contactEmail: string;
  contactOrg: string;
  contactAddressLines: string[];
  websiteUrl: string;
  rulesExtraBullets: { title: string; body: string }[];
  resources: TenantResourceItem[];
  faqs: TenantFaqItem[];
  gallery: TenantGalleryItem[];
  pastJudgesNote: string;
  pastJudges: { name: string; role: string }[];
  footerNote: string;
}

export const DEFAULT_4CD_THEME: TenantTheme = {
  primary: "#01775b",
  primaryDeep: "#015a45",
  accentLight: "#b5dbaf",
  accentSoft: "#d6ecd2",
  secondary: "#1a3a6c",
  secondaryDeep: "#122a4e",
  secondaryLight: "#9aa6d6",
  secondarySoft: "#c5cce8",
  paper: "#fbfaf5",
  bone: "#f3f1ea",
  ink: "#0e1d2c",
  ink2: "#36465a",
  ink3: "#6b7787",
  logoUrl: "/assets/dvc-logo-simple-green.svg",
  logoLightUrl: "/assets/dvc-logo-simple.svg",
  logoNavyUrl: "/assets/dvc-logo-simple-navy.svg",
  faviconUrl: "/assets/favicon.svg",
};

export const DEFAULT_4CD_COLLEGES: TenantCollege[] = [
  { name: "Diablo Valley College", campus: "Pleasant Hill", featured: true },
  { name: "Diablo Valley College — San Ramon", campus: "San Ramon", featured: true },
  { name: "Contra Costa College", campus: "San Pablo", featured: true },
  { name: "Los Medanos College", campus: "Pittsburg", featured: true },
  { name: "Los Medanos College — Brentwood", campus: "Brentwood", featured: true },
  { name: "Community Education (Non-Credit)", campus: "Districtwide" },
];

export const DEFAULT_4CD_MARKETING_CONTENT: TenantMarketingContent = {
  districtBarPrefix: "A program of the ",
  districtBarName: "Contra Costa Community College District",
  districtBarShort: "(4CD)",
  districtColleges: [
    "Contra Costa College",
    "Diablo Valley College",
    "Los Medanos College",
  ],
  heroEyebrowSuffix: "Diablo Valley College",
  heroTitleTop: "The 4CD",
  heroTitleAccent: "Pitch Competition",
  heroLede:
    "You can enter with any kind of business idea if you’re taking a 4CD class, including a non-credit Community Education class. Create an account, verify your phone, and pitch your idea to the Diablo Valley.",
  aboutHeading: "Who can enter?",
  aboutLead:
    "If you’re taking a class in the Contra Costa Community College District, you can enter.",
  aboutParagraphs: [
    "DVC hosts the competition at its Pleasant Hill campus. Past finalists have pitched ideas in wellness, food waste, hardware, and student support. Past winners have gone on to run pilots with Contra Costa County agencies and BART.",
    "One course is enough. A non-credit Community Education course counts, including ceramics, QuickBooks, ESL, or welding.",
    "Students, dual-enrolled high schoolers, and community members enrolled in a non-credit class use the same application.",
  ],
  enrollmentChips: [
    { label: "Diablo Valley College", featured: true },
    { label: "DVC San Ramon", featured: true },
    { label: "Contra Costa College", featured: true },
    { label: "Los Medanos College", featured: true },
    { label: "LMC Brentwood", featured: true },
    { label: "Community Ed · non-credit" },
    { label: "Dual enrollment" },
    { label: "Credit courses" },
    { label: "Any subject" },
  ],
  roomHeading: "What can you pitch?",
  valleyBig: "Bring the business you want to build.",
  valleyPlaces:
    "Concord · Pleasant Hill · Martinez · Walnut Creek · Pittsburg · Antioch · Brentwood · Oakley · Clayton · Lafayette · Danville · San Ramon · Moraga · Orinda · Richmond · San Pablo · Pinole",
  valleyBody: [
    "A second bakery location, an electrical business, or a medical device can all be good pitches.",
    "You don’t need a technical co-founder or a plan to raise venture capital. Tell the judges who your customers are and what you want to do next.",
  ],
  kindsHeading: "All teams use the same rubric",
  kindsBody:
    "There are no separate tracks. Judges use the same five criteria for a nail salon expansion and an AI product.",
  mainStreetLabel: "Main Street, trades & industry",
  mainStreetItems: [
    "Cafés, breweries, bakeries, taquerias",
    "Nail salons, barbers, fitness studios",
    "Construction trades · framing, electrical, HVAC, concrete",
    "Landscaping, cleaning, auto repair, hauling",
    "Aviation, manufacturing & industrial services",
    "Retail, childcare, bookkeeping, event work",
  ],
  techLabel: "Science, health & product",
  techItems: [
    "Biotech & life sciences",
    "Health tech & medical devices",
    "Software, apps & marketplaces",
    "AI & data tools",
    "Hardware, robotics & wearables",
    "Consumer products & packaged goods",
  ],
  communityHeading: "Join the Discord",
  communityBody:
    "Use Discord to ask us a question, find teammates, or get feedback on your deck before you pitch.",
  communityBullets: [
    "Ask the organizers a question",
    "Find teammates and co-founders across all three colleges",
    "Deck feedback and practice-pitch threads",
    "Workshop, office-hour, and deadline reminders",
    "Channels for local businesses and tech ideas",
    "Wednesday Zoom drop-ins at 4pm PT during the competition",
  ],
  discordUrl: "https://discord.gg/4DQQQBcjeW",
  weeklyZoomUrl:
    "https://4cd.zoom.us/j/81951415734?pwd=wcVIJTmR8dbI3TIA6Os4ezLP8xb6Y9.1",
  weeklyZoomLabel: "Join Wednesday Zoom (4pm) →",
  weeklyZoomNote:
    "Wednesdays at 4pm PT during the competition (Meeting ID 819 5141 5734, passcode vikings).",
  deckTemplateUrl:
    "https://docs.google.com/presentation/d/17qdEgdfOSC_BQvLUK5mTuSWFQwYwoTi1xpLz_Y_tjoE/edit?usp=sharing",
  deckTemplateNote:
    "It walks you through the problem, your solution, your customers, your progress, and what you’re asking for.",
  contactEmail: "rbuckley@dvc.edu",
  contactOrg: "DVC Business Department",
  contactAddressLines: ["321 Golf Club Rd", "Pleasant Hill, CA 94523"],
  websiteUrl: "https://www.4cdpitch.com",
  rulesExtraBullets: [],
  resources: [
    {
      title: "Pitch deck template",
      description:
        "A 10-slide template in Google Slides. To edit it, choose File → Make a copy, then export as PDF to upload.",
      url: "https://docs.google.com/presentation/d/17qdEgdfOSC_BQvLUK5mTuSWFQwYwoTi1xpLz_Y_tjoE/edit?usp=sharing",
      ctaLabel: "Open template →",
    },
    {
      title: "Weekly Zoom drop-in",
      description:
        "Wednesdays at 4pm PT during the competition. Bring your deck or any questions.",
      url: "https://4cd.zoom.us/j/81951415734?pwd=wcVIJTmR8dbI3TIA6Os4ezLP8xb6Y9.1",
      ctaLabel: "Join Zoom →",
    },
    {
      title: "Discord community",
      description:
        "Ask the organizers, find teammates, and get feedback on your deck.",
      url: "https://discord.gg/4DQQQBcjeW",
      ctaLabel: "Join Discord →",
    },
  ],
  faqs: [
    {
      question: "What does 4CD stand for?",
      answer:
        "The Contra Costa Community College District includes Contra Costa College in San Pablo, Diablo Valley College in Pleasant Hill and San Ramon, Los Medanos College in Pittsburg and Brentwood, and districtwide Community Education. A class at any of them counts.",
    },
    {
      question: "Who can apply?",
      answer:
        "Anyone taking a 4CD course can apply. Credit students, dual-enrolled high school students, and non-credit students use the same portal. There are no citizenship or status requirements.",
    },
    {
      question: "Why do I need to verify my phone number?",
      answer:
        "We confirm every applicant's mobile number with a quick one-time SMS code before you submit so organizers can reach you quickly about screening updates, finalist notifications, mentoring schedules, or event-day logistics.",
    },
    {
      question: "I'm not a student. Can I still compete?",
      answer:
        "Yes. One 4CD class is enough, in any subject. Cooking, ceramics, computer basics, ESL, QuickBooks, welding, and yoga all count. Keep your enrollment active through the live final.",
    },
    {
      question: "Does it count if the class is non-credit Community Education?",
      answer:
        "Yes. A non-credit Community Education class counts the same as a credit course, with no extra paperwork.",
    },
    {
      question: "My business isn't tech. Is it still a fit?",
      answer:
        "Yes. Restaurants, salons, trades, childcare, retail, and other local businesses are all welcome. Judges use the same five criteria for every team. You don’t need a technical co-founder, a prototype, or a growth chart.",
    },
    {
      question: "Does my idea need to be a real business already?",
      answer:
        "No. You can enter with an idea. If you already run the business, it must have less than $25,000 in total assets or annual revenue. Screeners score your idea and reasoning. You don’t lose points for being early, but evidence helps if you have it.",
    },
    {
      question: "Can I apply with a co-founder or team?",
      answer:
        "Yes. A team may have no more than five people, and you can also enter on your own. List every team member on the application; only listed members are eligible to present on stage.",
    },
    {
      question: "What does the application include?",
      answer:
        "A short description of your business idea and a PDF slide presentation of up to 15 slides (plus an optional Google Slides/Canva link). No video is required to apply. Finalists then submit a final-draft deck and an optional 1-minute public YouTube video.",
    },
    {
      question: "Is there a pitch deck template?",
      answer:
        "Yes. After the title slide, our 10-slide Google Slides template has one slide each for the problem, your solution, your team, the customer, how you sell to them, how many customers there are, your traction so far, how you'll scale your marketing, and your ask. Use File → Make a copy in Google Slides, then export as PDF to upload.",
    },
    {
      question: "Can I submit more than one application?",
      answer:
        "Yes, you can submit multiple applications. You can pitch only once at the final, on your own or with a team. If more than one of your entries makes the top 10, choose one to present in your dashboard.",
    },
    {
      question: "I entered a previous year. Can I compete again?",
      answer:
        "Yes, including past winners. Your new entry needs to be a different idea from the one you pitched before.",
    },
    {
      question: "What kind of mentoring do finalists get?",
      answer:
        "Finalists get two full weeks with mentors including 4CD business faculty, alumni founders, past judges, and local business owners. They review decks and financial models, coach pitches, and help teams rehearse in the venue.",
    },
    {
      question: "Is there a weekly Zoom session I can join?",
      answer:
        "During the competition, we meet on Wednesdays at 4pm PT on Zoom. Bring your deck or any questions (Meeting ID 819 5141 5734, passcode vikings).",
    },
    {
      question: "Do I keep ownership of my idea?",
      answer:
        "Yes. You retain 100% ownership of your venture, IP, and equity. The competition takes no equity, no fees, and no rights to your work. You grant us the right to use your name, logo, and pitch summary for promotional purposes only.",
    },
    {
      question: "Is the final event open to the public?",
      answer:
        "Yes. The final is free and you don’t have to be enrolled to attend. Invite friends and family. The audience votes live for People’s Choice right from their phones.",
    },
    {
      question: "Is there a flyer I can print about this competition?",
      answer:
        "Yes. Both flyers print on US Letter. Choose 100% or Actual Size in the print dialog. We also maintain an 11-slide info deck and a hallway screen slide.",
      flyerLinks: true,
    },
    {
      question: "I have a question that isn't here.",
      answer:
        "Ask in Discord for the fastest reply, or email rbuckley@dvc.edu. We’ll get back to you within two business days.",
    },
  ],
  gallery: [
    {
      src800: "/assets/images/event/event-2026-01-800.webp",
      srcFull: "/assets/images/event/event-2026-01.webp",
      srcJpg: "/assets/images/event/event-2026-01.jpg",
      alt: "Wide view from the back of the Diablo Room as a finalist presents beside a projected slide.",
      captionTitle: "On stage",
      captionBody:
        "A finalist presents to the room at the 2026 districtwide final.",
      width: 1024,
      height: 768,
      group: "2026 · 4CD Pitch Competition",
      groupNote: "Diablo Room · Pleasant Hill campus · November 20, 2026.",
    },
    {
      src800: "/assets/images/event/event-2026-02-800.webp",
      srcFull: "/assets/images/event/event-2026-02.webp",
      srcJpg: "/assets/images/event/event-2026-02.jpg",
      alt: "The Bloom & Brand presenter stands next to the team’s projected finalist slide.",
      captionTitle: "Bloom & Brand",
      captionBody:
        "Bloom & Brand presents its social media service for local businesses.",
      width: 1024,
      height: 768,
      group: "2026 · 4CD Pitch Competition",
      groupNote: "Diablo Room · Pleasant Hill campus · November 20, 2026.",
    },
    {
      src800: "/assets/images/event/event-2026-03-800.webp",
      srcFull: "/assets/images/event/event-2026-03.webp",
      srcJpg: "/assets/images/event/event-2026-03.jpg",
      alt: "Attendees at round tables face the front of the Diablo Room.",
      captionTitle: "In the audience",
      captionBody:
        "Attendees watch the pitches from the tables in the Diablo Room.",
      width: 1024,
      height: 768,
      group: "2026 · 4CD Pitch Competition",
      groupNote: "Diablo Room · Pleasant Hill campus · November 20, 2026.",
    },
    {
      src800: "/assets/images/event/event-2024-01-800.webp",
      srcFull: "/assets/images/event/event-2024-01.webp",
      srcJpg: "/assets/images/event/event-2024-01.jpg",
      alt: "A wide view of the Diablo Room from the back as the closing thank-you slide fills the screen, with the judging table at the front of the room.",
      captionTitle: "Closing slides",
      captionBody:
        "The last slide of the day: thank-yous to the sponsors, screeners, judges, committee, and speakers. Judges' table at the front, audience in rows.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/event-2024-02-800.webp",
      srcFull: "/assets/images/event/event-2024-02.webp",
      srcJpg: "/assets/images/event/event-2024-02.jpg",
      alt: "An organizer stands beside the projected PRIZES slide, which lists first- and second-place awards alongside sponsor logos.",
      captionTitle: "The prize slate",
      captionBody:
        "Reading out the prize slate before the awards — cash, coaching hours, and a sponsor video, with the sponsor bench listed down the left.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/event-2024-03-800.webp",
      srcFull: "/assets/images/event/event-2024-03.webp",
      srcJpg: "/assets/images/event/event-2024-03.jpg",
      alt: "Two people shake hands in front of the projected prizes slide; one holds an award.",
      captionTitle: "First place",
      captionBody: "The handshake. First place handed over at the front of the room.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/event-2024-04-800.webp",
      srcFull: "/assets/images/event/event-2024-04.webp",
      srcJpg: "/assets/images/event/event-2024-04.jpg",
      alt: "Members of the winning team walk an oversized check toward the front of the room while the judges' table looks on from the left.",
      captionTitle: "The check",
      captionBody:
        "The oversized check comes out. The judges' table sits a few feet away, at left.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/event-2024-05-800.webp",
      srcFull: "/assets/images/event/event-2024-05.webp",
      srcJpg: "/assets/images/event/event-2024-05.jpg",
      alt: "Three members of the Scholarise.org team hold an oversized $500 check with an organizer, standing in front of the prizes slide.",
      captionTitle: "Scholarise.org",
      captionBody:
        "Scholarise.org — first place, $500, 2024. The team that would come back and place third again in 2025.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/event-2024-06-800.webp",
      srcFull: "/assets/images/event/event-2024-06.webp",
      srcJpg: "/assets/images/event/event-2024-06.jpg",
      alt: "A student jazz combo plays at the side of the room.",
      captionTitle: "The reception",
      captionBody: "The reception afterward, played out by a student combo.",
      width: 1600,
      height: 1067,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
    },
    {
      src800: "/assets/images/event/press-2026-01.webp",
      srcFull: "/assets/images/event/press-2026-01.webp",
      srcJpg: "/assets/images/event/press-2026-01.jpg",
      alt: "The front page of the Walnut Creek Journal featuring WellPulse holding an oversized $1,000 check.",
      captionTitle: "In the paper",
      captionBody:
        "The 2025 final made the front page of the Walnut Creek Journal on January 9, 2026: Anya Gupta of WellPulse with the $1,000 first-place check.",
      width: 768,
      height: 1024,
      group: "2024 · DVC Business Pitch Competition",
      groupNote:
        "Diablo Room · Pleasant Hill campus · November 22, 2024. The last DVC final before the competition went districtwide.",
      objectPosition: "50% 75%",
    },
  ],
  pastJudgesNote: "New panel announced each October.",
  pastJudges: [
    { name: "Kim Trupiano", role: "Mayor, City of Clayton" },
    { name: "Ruby Grover Singh", role: "Sunvalley Shopping Center" },
    { name: "Nayab Siddiqui", role: "COO, ZAYNA Ventures" },
    { name: "Dan Siegel", role: "Local entrepreneur" },
    { name: "McGrail Reynolds", role: "The Coding School" },
    { name: "Jason Cragholm", role: "CEO, Qualscore" },
    { name: "Doug Skinner", role: "Founder, Intentional Management LLC" },
    { name: "Luther Daniel", role: "2026 Panel" },
    { name: "Ruide Zhu", role: "2026 Panel" },
    { name: "Vasudha Paul", role: "2026 Panel" },
  ],
  footerNote:
    "Hosted by Diablo Valley College at its Pleasant Hill campus. Open to anyone enrolled in a Contra Costa Community College District course.",
};

/**
 * Generates clean, white-labeled marketing content for non-4CD schools with
 * zero 4CD flyers, Discord/Zoom links, or 4CD-specific contact references.
 */
export function buildGenericTenantMarketingContent(params: {
  name: string;
  shortName: string;
  contactEmail: string;
  websiteUrl?: string;
}): TenantMarketingContent {
  const { name, shortName, contactEmail, websiteUrl = "" } = params;
  return {
    ...DEFAULT_4CD_MARKETING_CONTENT,
    districtBarPrefix: "Hosted by ",
    districtBarName: name,
    districtBarShort: `(${shortName})`,
    districtColleges: [name],
    heroEyebrowSuffix: shortName,
    heroTitleTop: shortName,
    heroTitleAccent: "Pitch Competition",
    heroLede: `Welcome to ${name}. Create an account, verify your mobile number, and submit your pitch deck.`,
    aboutHeading: `About ${shortName}`,
    aboutLead: `Open to students and community members enrolled at ${name}.`,
    aboutParagraphs: [
      "Customize this copy, eligibility details, and theme anytime from your organizer console.",
    ],
    enrollmentChips: [{ label: name, featured: true }],
    valleyPlaces: name,
    communityHeading: "Connect with Organizers",
    communityBody:
      "Reach out to the competition team with questions about eligibility, mentoring, or your pitch deck.",
    communityBullets: [
      "Ask organizers a question about eligibility or rules",
      "Connect with teammates and co-founders",
      "Get deck feedback before submission",
    ],
    discordUrl: `mailto:${contactEmail}`,
    weeklyZoomUrl: "",
    weeklyZoomLabel: "",
    weeklyZoomNote: "",
    deckTemplateUrl:
      "https://docs.google.com/presentation/d/17qdEgdfOSC_BQvLUK5mTuSWFQwYwoTi1xpLz_Y_tjoE/edit?usp=sharing",
    contactEmail,
    contactOrg: name,
    contactAddressLines: [],
    websiteUrl,
    resources: [
      {
        title: "10-slide pitch deck template",
        description:
          "Make a copy in Google Slides, customize for your idea, and export as PDF (15 slides max) to upload.",
        url: "https://docs.google.com/presentation/d/17qdEgdfOSC_BQvLUK5mTuSWFQwYwoTi1xpLz_Y_tjoE/edit?usp=sharing",
        ctaLabel: "Open template →",
      },
    ],
    faqs: [
      {
        question: "Who can apply?",
        answer: `Students and eligible community members affiliated with ${name} can create an account and submit an entry.`,
      },
      {
        question: "Why do I need to verify my phone number?",
        answer:
          "We confirm every applicant's mobile number with a quick SMS code so organizers can reach you about screening updates, finalist selection, and event-day logistics.",
      },
      {
        question: "What does the application include?",
        answer:
          "A short description of your business idea and a PDF pitch deck (up to the cycle slide limit). Finalists also submit a final-draft deck and an optional 1-minute YouTube video.",
      },
      {
        question: "Do I keep ownership of my idea?",
        answer:
          "Yes. You retain 100% ownership of your venture, IP, and equity. The competition takes no equity and no fees.",
      },
      {
        question: "I have another question.",
        answer: `Email the organizers at ${contactEmail}.`,
      },
    ],
    gallery: [],
    pastJudges: [],
    footerNote: `Hosted by ${name} on the Pitch Competition platform.`,
  };
}
