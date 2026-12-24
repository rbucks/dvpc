import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import {
  tenants,
  tenantMemberships,
  cycles,
  user as userTable,
  type ArchivedFinalistEntry,
  type CyclePrize,
  type CycleTimelineItem,
  type CycleAgendaItem,
} from "./schema";
import {
  DEFAULT_4CD_THEME,
  DEFAULT_4CD_COLLEGES,
  DEFAULT_4CD_MARKETING_CONTENT,
} from "../lib/domain/tenant";
import {
  DEFAULT_SCREENING_RUBRIC,
  DEFAULT_FINAL_RUBRIC,
} from "../lib/domain/rubric";

const PRIZES_2026_2027: CyclePrize[] = [
  {
    rank: "1st",
    placeLabel: "Grand Prize",
    amount: "1,000",
    title: "First Place",
    description:
      "The winner is recognized on stage and gets introductions to local investors, lenders, and small-business advisors.",
    sponsorName: "Sunvalley Shopping Center",
    sponsorLogoUrl: "/assets/sponsors/sunvalley.svg",
    featured: true,
  },
  {
    rank: "2nd",
    placeLabel: "Runner-up",
    amount: "500",
    title: "Second Place",
    description: "The team can continue working with mentors after the final.",
    sponsorName: "Shovels",
    sponsorLogoUrl: "/assets/sponsors/shovels.svg",
  },
  {
    rank: "3rd",
    placeLabel: "Third",
    amount: "250",
    title: "Third Place",
    description: "Cash prize and recognition.",
    sponsorWanted: true,
  },
  {
    rank: "peoples_choice",
    placeLabel: "Audience vote",
    amount: "50",
    title: "People's Choice",
    description: "Live audience vote during the final. Open to all finalists.",
  },
];

const FINALISTS_2026: ArchivedFinalistEntry[] = [
  {
    teamName: "TeacherAssist",
    badge: "1st · $1,000",
    awardKind: "winner-1",
    description:
      "An AI-powered, all-in-one platform that gives teachers their time back with schedule management, student performance analytics, lesson plan feedback, and grading assistance.",
    founders: "Suvd Budragchaa, Ravipat Rodphothong & Valentin Albrecht",
    collegeOrCity: "DVC",
  },
  {
    teamName: "ReWear Campus",
    badge: "2nd · $500",
    awardKind: "winner-2",
    description:
      "A mobile-first marketplace where verified students sell textbooks, school supplies, and clothing to classmates, with payments and meetups at designated campus SafeZones. Starting at Los Medanos College.",
    founders: "Arzo Kaifi",
    collegeOrCity: "LMC",
  },
  {
    teamName: "LingoLens",
    badge: "3rd · $250",
    awardKind: "winner-3",
    description:
      "A smart translation glasses concept that shows written text, like signs, menus, and books, in the wearer's preferred language through a connected mobile app.",
    founders: "Hasti Noroozi",
    collegeOrCity: "DVC",
  },
  {
    teamName: "GraftDesk",
    badge: "People's Choice · $50",
    awardKind: "winner-pc",
    description:
      "An AI receptionist for tradespeople that answers calls in the company's name, books the job, flags emergencies, and texts missed callers back within 90 seconds. Subscriptions start at $79 a month.",
    founders: "Emmett Guthmore",
    collegeOrCity: "DVC",
  },
  {
    teamName: "AreaOne",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "A game-based learning and intervention platform for grades 3–8. A wrong answer triggers a targeted hint and a retry instead of a dead end, and teachers see which students are stuck and what to do next.",
    founders: "Francis Dolojan",
    collegeOrCity: "DVC",
  },
  {
    teamName: "Bloom & Brand",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "Social media management for local small businesses: Instagram and TikTok content plus simple brand strategy, starting at $300 a month. Launching with independent beauty and aesthetic businesses in Walnut Creek, Danville, San Ramon, and Dublin.",
    founders: "Araceli Fernandez Teopantitla",
    collegeOrCity: "DVC",
  },
  {
    teamName: "The Integrated Early Learning Curriculum",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "An early childhood education company that pairs a customizable, play-based curriculum with educator training and personalized services for families, so teachers teach with confidence and children learn through play.",
    founders: "Karina Laguna Agustin",
    collegeOrCity: "DVC",
  },
  {
    teamName: "Loop Locker",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "A smart rental locker system for college dorms and apartment communities, where residents rent tools, board games, art supplies, and event essentials through an app.",
    founders: "Venus Aziz",
    collegeOrCity: "LMC",
  },
  {
    teamName: "Mac and Wings",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "A Bay Area-inspired food concept built on loaded chicken fries, mac and cheese, and chicken sandwiches, with signature sauces inspired by Bay Area cities and culture.",
    founders: "Louis Akins",
    collegeOrCity: "DVC",
  },
  {
    teamName: "Spirvo",
    badge: "Finalist",
    awardKind: "finalist",
    description:
      "An AI-first personal assistant for student life that organizes email, deadlines, schedules, and study plans, and acts on a student's behalf with their permission.",
    founders: "Aayush Bhasin",
    collegeOrCity: "DVC",
  },
];

const FINALISTS_2025: ArchivedFinalistEntry[] = [
  {
    teamName: "WellPulse",
    badge: "1st · $1,000",
    awardKind: "winner-1",
    description:
      "Anonymous, QR-code based wellness survey giving organizations real-time insight into mental health trends while protecting individual privacy. Now piloting at the county and BART level.",
    founders: "Anya Gupta",
    collegeOrCity: "Walnut Creek",
  },
  {
    teamName: "Leftoverly",
    badge: "2nd · $500",
    awardKind: "winner-2",
    description:
      "Helping restaurants reduce food waste by selling surplus meals at affordable prices. Founded by a dual-enrolled DVC student and Northgate High School junior.",
    founders: "Zachary Lee",
    collegeOrCity: "Concord",
  },
  {
    teamName: "Scholarise",
    badge: "3rd · $250",
    awardKind: "winner-3",
    description:
      "Helping community college students track scholarships, internships, and coursework as they prepare to transfer. Prize money funded a scholarship for underrepresented transfer students.",
    founders: "Floris Brussaard",
    collegeOrCity: "Concord",
  },
  {
    teamName: "Garydian Angel",
    badge: "People's Choice · $50",
    awardKind: "winner-pc",
    description:
      "A voice-activated wristband focused on calm, family-centered safety alerts. Selected by audience vote on the night of the competition.",
    founders: "Anzell Ross",
  },
];

const FINALISTS_2024: ArchivedFinalistEntry[] = [
  {
    teamName: "Scholarise.org",
    badge: "1st Place",
    awardKind: "winner-1",
    description:
      "Scholarships, internships, coursework tracking, and essay help for community college students.",
    founders: "Floris Brussaard",
  },
  {
    teamName: "JobJump",
    badge: "Finalist",
    awardKind: "finalist",
    description: "A platform connecting talented teens with freelance opportunities.",
    founders: "Mauricio Herrera",
  },
  {
    teamName: "ClickInvest",
    badge: "Finalist",
    awardKind: "finalist",
    description: "Investment coaching for young adults.",
    founders: "Vanessa Lule",
  },
  {
    teamName: "DreaMe Dolls",
    badge: "Finalist",
    awardKind: "finalist",
    description: "Diverse plush dolls empowering children to embrace their heritage.",
    founders: "Tenisha Manoharan",
  },
  {
    teamName: "ATRUST",
    badge: "Finalist",
    awardKind: "finalist",
    description: "An app that detects scam calls, messages, and emails.",
    founders: "Yahaira Kqrimaya",
  },
  {
    teamName: "Gaiter",
    badge: "Finalist",
    awardKind: "finalist",
    description: "Software enhancing triage accuracy with integrated patient histories.",
    founders: "Jessica Nguyen",
  },
  {
    teamName: "Hyperband",
    badge: "Finalist",
    awardKind: "finalist",
    description: "A wristband that buzzes until you complete tasks in the app.",
    founders: "Brooke Clifton",
  },
  {
    teamName: "Healthy Habits Helper",
    badge: "Finalist",
    awardKind: "finalist",
    description: "Keychain accessory promoting healthy habits and goal progress.",
    founders: "Madeleine Lee",
  },
  {
    teamName: "Camels & Sunsets · Storytime",
    badge: "Finalist",
    awardKind: "finalist",
    description: "Clothing brand merging UAE heritage with California style.",
    founders: "Ahmed Alwaswasi",
  },
  {
    teamName: "Audiobook Tool",
    badge: "Finalist",
    awardKind: "finalist",
    description: "A tool for easily converting owned books to audio.",
    founders: "Andrew Gabriel",
  },
];

const TIMELINE_2027: CycleTimelineItem[] = [
  {
    dateLabel: "Sept 15",
    subLabel: "Applications open",
    title: "Applications open",
    description:
      "Create your account, verify your mobile number via SMS code, and submit a short business description plus a PDF deck of up to 15 slides.",
  },
  {
    dateLabel: "Nov 1",
    subLabel: "Deadline · 11:59pm PT",
    title: "Applications due at 11:59pm",
    description:
      "The deadline is 11:59pm PT on Monday, Nov 1. Applicants submit a short business description and a PDF deck of no more than 15 slides. No video or late entries. The screeners begin review the next morning.",
    highlight: true,
  },
  {
    dateLabel: "Nov 5",
    subLabel: "Finalists named",
    title: "Finalists announced",
    description:
      "Two screeners review each application. The 10 teams with the highest scores advance and submit a final deck. They can also submit an optional one-minute public YouTube video.",
  },
  {
    dateLabel: "Nov 5 → 19",
    subLabel: "Mentoring window",
    title: "Two weeks of mentoring",
    description:
      "Mentors help finalists with their decks, pitches, and financial models. Teams get a practice session. Local business teams can work with operators and lenders.",
  },
  {
    dateLabel: "Nov 19",
    subLabel: "Live final",
    title: "Final presentations and awards",
    description:
      "Teams have five minutes to pitch and five minutes for judges' questions. The audience votes live for People's Choice before awards and the reception.",
    highlight: true,
  },
];

const AGENDA_2027: CycleAgendaItem[] = [
  { time: "8:30am", title: "Doors open" },
  { time: "9:00am", title: "Welcome" },
  {
    time: "9:15am",
    title: "Pitches",
    detail: "Ten finalist teams · five minutes to pitch, five for questions",
    highlight: true,
  },
  { time: "11:00am", title: "Judges' deliberation and keynote remarks" },
  { time: "11:30am", title: "Awards and lunch reception" },
];

async function seed() {
  console.log("Seeding 4CD tenant and historical + 2027 cycles...");

  // 1. Upsert 4cd tenant (preserve existing edits if already created? No, ensure base exists)
  await db
    .insert(tenants)
    .values({
      id: "tenant_4cd",
      slug: "4cd",
      name: "The 4CD Pitch Competition",
      shortName: "4CD Pitch",
      customDomain: "www.4cdpitch.com",
      theme: DEFAULT_4CD_THEME,
      colleges: DEFAULT_4CD_COLLEGES,
      marketingContent: DEFAULT_4CD_MARKETING_CONTENT,
      requirePhoneVerification: true,
    })
    .onConflictDoNothing();

  // 2. Historical cycles (2024, 2025, 2026)
  await db
    .insert(cycles)
    .values([
      {
        id: "cycle_4cd_2026",
        tenantId: "tenant_4cd",
        slug: "2026",
        year: 2026,
        title: "The 4CD Pitch Competition",
        subtitle: "The 4CD Pitch Competition",
        isActive: false,
        phase: "completed",
        opensAt: new Date("2026-09-15T09:00:00-07:00"),
        deadlineAt: new Date("2026-11-02T23:59:59-08:00"),
        finalistsAnnouncedAt: new Date("2026-11-06T09:00:00-08:00"),
        finalEventAt: new Date("2026-11-20T08:30:00-08:00"),
        venue: "Diablo Room · Pleasant Hill campus",
        finalDateLabel: "Fri · Nov 20, 2026",
        finalDayShort: "Nov 20",
        finalDaySub: "Friday · 2026",
        finalMetaLine: "Diablo Room · Nov 20, 2026",
        prizes: PRIZES_2026_2027,
        timeline: TIMELINE_2027,
        agenda: AGENDA_2027,
        keynote: {
          name: "Bret Sweet",
          role: "Economic Development Manager, City of Pleasant Hill",
          photoUrl: "/assets/images/speakers/bret-sweet.jpg",
          photoWebpUrl: "/assets/images/speakers/bret-sweet.webp",
        },
        screeningRubric: DEFAULT_SCREENING_RUBRIC,
        finalRubric: DEFAULT_FINAL_RUBRIC,
        archivedFinalists: FINALISTS_2026,
        peoplesChoiceOpen: false,
        resultsPublished: true,
      },
      {
        id: "cycle_4cd_2025",
        tenantId: "tenant_4cd",
        slug: "2025",
        year: 2025,
        title: "4CD Districtwide Final",
        subtitle: "4CD Districtwide Final",
        isActive: false,
        phase: "completed",
        venue: "Pleasant Hill campus · Jan 2026 recap",
        finalDateLabel: "Nov 21, 2025",
        finalDayShort: "Nov 21",
        finalDaySub: "Friday · 2025",
        finalMetaLine: "Pleasant Hill campus · Jan 2026 recap",
        prizes: PRIZES_2026_2027,
        timeline: [],
        agenda: [],
        keynote: null,
        screeningRubric: DEFAULT_SCREENING_RUBRIC,
        finalRubric: DEFAULT_FINAL_RUBRIC,
        archivedFinalists: FINALISTS_2025,
        peoplesChoiceOpen: false,
        resultsPublished: true,
      },
      {
        id: "cycle_4cd_2024",
        tenantId: "tenant_4cd",
        slug: "2024",
        year: 2024,
        title: "DVC Business Pitch Competition",
        subtitle: "DVC Business Pitch Competition",
        isActive: false,
        phase: "completed",
        venue: "Diablo Room · November 22, 2024",
        finalDateLabel: "Nov 22, 2024",
        finalDayShort: "Nov 22",
        finalDaySub: "Friday · 2024",
        finalMetaLine: "Diablo Room · November 22, 2024",
        prizes: PRIZES_2026_2027,
        timeline: [],
        agenda: [],
        keynote: null,
        screeningRubric: DEFAULT_SCREENING_RUBRIC,
        finalRubric: DEFAULT_FINAL_RUBRIC,
        archivedFinalists: FINALISTS_2024,
        peoplesChoiceOpen: false,
        resultsPublished: true,
      },
      {
        id: "cycle_4cd_2027",
        tenantId: "tenant_4cd",
        slug: "2027",
        year: 2027,
        title: "The 4CD Pitch Competition",
        subtitle: "Diablo Valley College · 2027",
        isActive: true,
        phase: "open",
        // Set opensAt in the past so the seeded `open` 2027 cycle is immediately usable
        // for local dev testing while `opensAt` enforcement is active. Update in Admin for prod.
        opensAt: new Date("2026-01-01T09:00:00-08:00"),
        deadlineAt: new Date("2027-11-01T23:59:59-07:00"),
        finalistsAnnouncedAt: new Date("2027-11-05T09:00:00-07:00"),
        finalEventAt: new Date("2027-11-19T08:30:00-08:00"),
        venue: "Diablo Room · Pleasant Hill campus",
        finalDateLabel: "Fri · Nov 19, 2027 · 9:00am",
        finalDayShort: "Nov 19",
        finalDaySub: "Friday · 2027",
        finalMetaLine: "Friday, Nov 19, 2027 · Diablo Room · Pleasant Hill campus",
        pitchFormatLabel: "Five minutes to pitch, five minutes for questions",
        maxSlides: 15,
        maxTeamSize: 5,
        maxFinalists: 10,
        existingBusinessCapUsd: 25000,
        prizes: PRIZES_2026_2027,
        timeline: TIMELINE_2027,
        agenda: AGENDA_2027,
        keynote: {
          name: "Bret Sweet (2026 Keynote — 2027 TBA)",
          role: "Economic Development Manager, City of Pleasant Hill",
          photoUrl: "/assets/images/speakers/bret-sweet.jpg",
          photoWebpUrl: "/assets/images/speakers/bret-sweet.webp",
        },
        screeningRubric: DEFAULT_SCREENING_RUBRIC,
        finalRubric: DEFAULT_FINAL_RUBRIC,
        archivedFinalists: [],
        peoplesChoiceOpen: false,
        resultsPublished: false,
      },
    ])
    .onConflictDoNothing();

  // 3. Optionally grant super-admin + 4cd admin to SEED_ADMIN_EMAIL if user already exists
  const seedAdminEmail = (process.env.SEED_ADMIN_EMAIL || "rbuckley@dvc.edu")
    .toLowerCase()
    .trim();
  const [adminUser] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.email, seedAdminEmail))
    .limit(1);

  if (adminUser) {
    await db
      .update(userTable)
      .set({ isSuperAdmin: true })
      .where(eq(userTable.id, adminUser.id));
    await db
      .insert(tenantMemberships)
      .values({
        id: `tm_tenant_4cd_${adminUser.id}`.slice(0, 48),
        tenantId: "tenant_4cd",
        userId: adminUser.id,
        role: "tenant_admin",
      })
      .onConflictDoNothing();
    console.log(`Granted super-admin & 4cd admin to ${seedAdminEmail}`);
  }

  console.log("Seed complete.");
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
