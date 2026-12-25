import { config } from "dotenv";
config({ path: ".env.local" });
config();
// tsx leaves NODE_ENV unset, and decks may be saved as local files only in development.
if (!process.env.NODE_ENV) Object.assign(process.env, { NODE_ENV: "development" });

import { randomBytes } from "crypto";
import { and, eq, or } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { db, pool } from "./index";
import { isLocalDatabase } from "./local-only";
import {
  user as userTable,
  account as accountTable,
  tenants,
  tenantMemberships,
  cycles,
  cycleRoles,
  applications,
  applicationMembers,
} from "./schema";
import { uploadPdfFile } from "../lib/storage";
import {
  buildGenericTenantMarketingContent,
  DEFAULT_4CD_THEME,
  type TenantTheme,
} from "../lib/domain/tenant";
import {
  DEFAULT_SCREENING_RUBRIC,
  DEFAULT_FINAL_RUBRIC,
} from "../lib/domain/rubric";

/** One password for all demo accounts. Without the setting, each run makes a new one. */
const chosenPassword = process.env.DEMO_PASSWORD?.trim();
const DEMO_PASSWORD = chosenPassword || randomBytes(12).toString("base64url");

async function ensureUser(params: {
  id: string;
  email: string;
  name: string;
  phoneNumber?: string;
  phoneNumberVerified?: boolean;
  city?: string;
  defaultCollege?: string;
  enrollmentType?: string;
  isSuperAdmin?: boolean;
}) {
  const email = params.email.toLowerCase();
  const [existing] = await db
    .select()
    .from(userTable)
    .where(or(eq(userTable.id, params.id), eq(userTable.email, email)))
    .limit(1);
  // Someone's own account with this address is used as it is. Its password stays.
  if (existing && existing.id !== params.id) return existing.id;

  const hashed = await hashPassword(DEMO_PASSWORD);
  const userId = params.id;

  if (!existing) {
    await db.insert(userTable).values({
      id: userId,
      email,
      name: params.name,
      emailVerified: true,
      phoneNumber: params.phoneNumber ?? null,
      phoneNumberVerified: Boolean(params.phoneNumberVerified),
      phoneVerifiedAt: params.phoneNumberVerified ? new Date() : null,
      city: params.city ?? null,
      defaultCollege: params.defaultCollege ?? null,
      enrollmentType: params.enrollmentType ?? null,
      isSuperAdmin: Boolean(params.isSuperAdmin),
    });
  } else {
    await db
      .update(userTable)
      .set({ email, name: params.name })
      .where(eq(userTable.id, userId));
  }

  const [acct] = await db
    .select()
    .from(accountTable)
    .where(eq(accountTable.userId, userId))
    .limit(1);

  if (acct) {
    await db.update(accountTable).set({ password: hashed }).where(eq(accountTable.id, acct.id));
  } else {
    await db.insert(accountTable).values({
      id: `acct_${userId}`,
      accountId: userId,
      providerId: "credential",
      userId,
      password: hashed,
    });
  }

  return userId;
}

async function generateDemoDeckPdf(title: string, founder: string, slides = 5) {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const slideTitles = [
    title,
    "The Problem",
    "Our Solution",
    "Target Market & Traction",
    "The Ask",
  ];

  for (let i = 0; i < slides; i++) {
    const page = doc.addPage([960, 540]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: 960,
      height: 540,
      color: i === 0 ? rgb(0.004, 0.467, 0.357) : rgb(0.984, 0.98, 0.961),
    });
    const textColor =
      i === 0 ? rgb(0.71, 0.859, 0.686) : rgb(0.102, 0.227, 0.424);
    const subColor = i === 0 ? rgb(0.9, 0.95, 0.89) : rgb(0.21, 0.27, 0.35);

    page.drawText(slideTitles[i] ?? `Slide ${i + 1}`, {
      x: 64,
      y: 340,
      size: i === 0 ? 48 : 36,
      font: fontBold,
      color: textColor,
    });
    page.drawText(
      i === 0
        ? `Presented by ${founder} · 4CD Pitch Competition Demo Deck`
        : `Sample content for ${title} (Slide ${i + 1} of ${slides}).`,
      {
        x: 64,
        y: 260,
        size: 20,
        font,
        color: subColor,
      }
    );
  }

  return Buffer.from(await doc.save());
}

async function seedDemo() {
  if (!isLocalDatabase(pool.options)) {
    throw new Error(
      "This command only works on a database on this computer: DATABASE_URL must point to localhost, 127.0.0.1 or ::1. Nothing was written."
    );
  }
  console.log("Seeding demo accounts, sample applications, and second tenant...");

  // 1. Demo users
  const adminId = await ensureUser({
    id: "user_demo_admin",
    email: "admin@example.com",
    name: "Demo Admin",
    phoneNumber: "+19255550100",
    phoneNumberVerified: true,
    city: "Pleasant Hill",
    defaultCollege: "Diablo Valley College",
    isSuperAdmin: true,
  });

  const screener1Id = await ensureUser({
    id: "user_demo_screener1",
    email: "screener1@example.com",
    name: "Demo Screener One",
    phoneNumber: "+19255550101",
    phoneNumberVerified: true,
  });

  const screener2Id = await ensureUser({
    id: "user_demo_screener2",
    email: "screener2@example.com",
    name: "Demo Screener Two",
    phoneNumber: "+19255550102",
    phoneNumberVerified: true,
  });

  const judge1Id = await ensureUser({
    id: "user_demo_judge1",
    email: "judge1@example.com",
    name: "Demo Judge One",
    phoneNumber: "+19255550103",
    phoneNumberVerified: true,
  });

  const judge2Id = await ensureUser({
    id: "user_demo_judge2",
    email: "judge2@example.com",
    name: "Demo Judge Two",
    phoneNumber: "+19255550104",
    phoneNumberVerified: true,
  });

  const studentId = await ensureUser({
    id: "user_demo_student",
    email: "student@example.com",
    name: "Demo Student",
    phoneNumber: "+19255550199",
    phoneNumberVerified: true,
    city: "Concord",
    defaultCollege: "Diablo Valley College",
    enrollmentType: "credit",
  });

  await ensureUser({
    id: "user_demo_newstudent",
    email: "newstudent@example.com",
    name: "Demo New Student",
    phoneNumberVerified: false,
    city: "Pittsburg",
    defaultCollege: "Los Medanos College",
    enrollmentType: "non_credit",
  });

  // The seed leaves the 2027 cycle closed. Open it here so the demo can take entries.
  await db
    .update(cycles)
    .set({ phase: "open", opensAt: new Date("2026-01-01T09:00:00-08:00") })
    .where(and(eq(cycles.id, "cycle_4cd_2027"), eq(cycles.phase, "upcoming")));

  // 2. Memberships & 2027 roles for 4cd
  await db
    .insert(tenantMemberships)
    .values({
      id: "tm_4cd_demo_admin",
      tenantId: "tenant_4cd",
      userId: adminId,
      role: "tenant_admin",
    })
    .onConflictDoNothing();

  const roles = [
    {
      id: "cr_4cd_2027_admin",
      userId: adminId,
      invitedEmail: "admin@example.com",
      displayName: "Demo Admin",
      titleOrAffiliation: "Organizer, DVC Business",
      role: "admin" as const,
    },
    {
      id: "cr_4cd_2027_scr1",
      userId: screener1Id,
      invitedEmail: "screener1@example.com",
      displayName: "Demo Screener One",
      titleOrAffiliation: "Business Faculty, DVC",
      role: "screener" as const,
    },
    {
      id: "cr_4cd_2027_scr2",
      userId: screener2Id,
      invitedEmail: "screener2@example.com",
      displayName: "Demo Screener Two",
      titleOrAffiliation: "Alumni Founder",
      role: "screener" as const,
    },
    {
      id: "cr_4cd_2027_jdg1",
      userId: judge1Id,
      invitedEmail: "judge1@example.com",
      displayName: "Demo Judge One",
      titleOrAffiliation: "Local Entrepreneur",
      role: "judge" as const,
    },
    {
      id: "cr_4cd_2027_jdg2",
      userId: judge2Id,
      invitedEmail: "judge2@example.com",
      displayName: "Demo Judge Two",
      titleOrAffiliation: "Community Banker",
      role: "judge" as const,
    },
  ];

  for (const r of roles) {
    await db
      .insert(cycleRoles)
      .values({
        ...r,
        tenantId: "tenant_4cd",
        cycleId: "cycle_4cd_2027",
        isActive: true,
        isStandIn: false,
        acceptedAt: new Date(),
      })
      .onConflictDoNothing();
  }

  // 3. Seed realistic 2027 sample applications with real PDF decks
  const sampleApps = [
    {
      id: "app_demo_01",
      businessName: "Delta Grounds Coffee Cart",
      summary:
        "Mobile espresso and pan dulce cart serving commuters at Pittsburg/Bay Point BART and campus events.",
      ideaDescription:
        "Morning commuters and evening community college students lack affordable, fast specialty coffee near the transit corridor. Delta Grounds launches a permitted electric espresso cart with locally roasted beans and pan dulce from a family bakery in Antioch.",
      rationale:
        "Surveyed 85 commuters over two weekends; 68% said they would buy a $4–$6 coffee if the wait was under 3 minutes. Secured tentative supplier quotes and food handler permits.",
      college: "Los Medanos College",
      enrollmentType: "credit",
      members: [
        {
          id: "mem_demo_01a",
          fullName: "Demo Student",
          email: "student@example.com",
          college: "Los Medanos College",
          isLead: true,
        },
        {
          id: "mem_demo_01b",
          fullName: "Demo Teammate",
          email: "teammate@example.com",
          college: "Los Medanos College",
          isLead: false,
        },
      ],
    },
    {
      id: "app_demo_02",
      businessName: "Gridline HVAC Dispatch",
      summary:
        "Text-first scheduling and preventive maintenance reminders for independent East Bay HVAC contractors.",
      ideaDescription:
        "Solo and 3-truck HVAC shops lose repeat tune-up revenue because they live out of their phones and spreadsheets. Gridline automates seasonal SMS check-ins, filter reminders, and one-tap booking windows.",
      rationale:
        "Interviewed 6 licensed C-20 contractors in Concord and Martinez; two agreed to test a manual concierge version for $99/month.",
      college: "Diablo Valley College",
      enrollmentType: "non_credit",
      members: [
        {
          id: "mem_demo_02a",
          fullName: "Demo Student",
          email: "student@example.com",
          college: "Diablo Valley College",
          isLead: true,
        },
      ],
    },
    {
      id: "app_demo_03",
      businessName: "BayRoot Compost Pick-Up",
      summary:
        "Weekly five-gallon kitchen scrap bucket swap for Pleasant Hill and Walnut Creek townhome residents.",
      ideaDescription:
        "Apartment and townhome dwellers want to divert food waste without smelly countertop bins. BayRoot swaps sealed carbon-lined buckets curbside every Tuesday and returns finished compost twice a year.",
      rationale:
        "SB 1383 awareness is growing locally. Pilot waitlist has 29 households from neighborhood Facebook groups at $18/month.",
      college: "Contra Costa College",
      enrollmentType: "credit",
      members: [
        {
          id: "mem_demo_03a",
          fullName: "Demo Founder",
          email: "founder@example.com",
          college: "Contra Costa College",
          isLead: true,
        },
      ],
    },
  ];

  for (const app of sampleApps) {
    const [exists] = await db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.id, app.id))
      .limit(1);

    if (exists) continue;

    const pdfBuf = await generateDemoDeckPdf(
      app.businessName,
      app.members[0].fullName,
      5
    );
    const stored = await uploadPdfFile({
      key: `demo/4cd/2027/${app.id}-initial.pdf`,
      buffer: pdfBuf,
      contentType: "application/pdf",
    });

    await db.insert(applications).values({
      id: app.id,
      tenantId: "tenant_4cd",
      cycleId: "cycle_4cd_2027",
      leadUserId: studentId,
      businessName: app.businessName,
      summary: app.summary,
      ideaDescription: app.ideaDescription,
      rationale: app.rationale,
      college: app.college,
      enrollmentType: app.enrollmentType,
      courseEnrolledConfirmed: true,
      isExistingBusiness: false,
      underRevenueCapConfirmed: true,
      isRepeatEntrant: false,
      newConceptConfirmed: true,
      ipAgreementConfirmed: true,
      initialDeckUrl: stored.url,
      initialDeckFilename: `${app.id}-pitch-deck.pdf`,
      initialDeckSlideCount: 5,
      status: "submitted",
      submittedAt: new Date(),
    });

    await db.insert(applicationMembers).values(
      app.members.map((m) => ({
        ...m,
        applicationId: app.id,
      }))
    );
  }

  // 4. Second demo tenant to verify multi-tenancy end-to-end
  const sampleTheme: TenantTheme = {
    ...DEFAULT_4CD_THEME,
    primary: "#7a1f2b",
    primaryDeep: "#5a141e",
    accentLight: "#f4d35e",
    accentSoft: "#fbf0c4",
    secondary: "#1f2937",
    secondaryDeep: "#111827",
    secondaryLight: "#cbd5e1",
    secondarySoft: "#e2e8f0",
  };

  await db
    .insert(tenants)
    .values({
      id: "tenant_sample_college",
      slug: "sample-college",
      name: "Sierra Valley College Pitch",
      shortName: "SVC Pitch",
      customDomain: null,
      theme: sampleTheme,
      colleges: [
        { name: "Sierra Valley College", campus: "Main Campus", featured: true },
        { name: "SVC Workforce Center", campus: "East Campus" },
      ],
      marketingContent: {
        ...buildGenericTenantMarketingContent({
          name: "Sierra Valley College Pitch",
          shortName: "SVC Pitch",
          contactEmail: "admin@example.com",
          websiteUrl: "http://localhost:3000/sample-college",
        }),
        districtBarName: "Sierra Valley College District",
        districtBarShort: "(SVC)",
        districtColleges: ["Main Campus", "Workforce Center"],
        heroEyebrowSuffix: "Sierra Valley College",
        heroTitleTop: "Sierra Valley",
        heroTitleAccent: "Pitch Challenge",
        heroLede:
          "Demo tenant showing multi-school isolation: unique handle (/sample-college), custom burgundy & gold branding, independent cycles, rubrics, and applicant portals.",
        aboutHeading: "About Sierra Valley Pitch",
        aboutLead:
          "One shared platform — each college gets its own handle, brand palette, applications, and live judging room.",
        aboutParagraphs: [
          "This tenant exists in the demo seed to demonstrate multi-tenant routing and theming alongside /4cd.",
        ],
        enrollmentChips: [
          { label: "Sierra Valley College", featured: true },
          { label: "Workforce Center", featured: true },
          { label: "Community Ed" },
        ],
        valleyPlaces: "Main Campus · East Campus · Downtown Innovation Hub",
        footerNote:
          "Sierra Valley College demo tenant on the shared Pitch Competition platform.",
        contactOrg: "SVC Entrepreneurship Center",
        contactAddressLines: ["100 College Way", "Demo City, CA 94000"],
        pastJudges: [{ name: "Demo Judge", role: "Community Advisor" }],
      },
      requirePhoneVerification: true,
    })
    .onConflictDoNothing();

  await db
    .insert(cycles)
    .values({
      id: "cycle_svc_2027",
      tenantId: "tenant_sample_college",
      slug: "2027",
      year: 2027,
      title: "Sierra Valley Pitch Challenge",
      subtitle: "Sierra Valley College · 2027",
      isActive: true,
      phase: "open",
      // Set opensAt in the past so the seeded `open` demo cycle is immediately usable locally.
      opensAt: new Date("2026-01-01T09:00:00-08:00"),
      deadlineAt: new Date("2027-11-10T23:59:59-08:00"),
      finalistsAnnouncedAt: new Date("2027-11-14T09:00:00-08:00"),
      finalEventAt: new Date("2027-11-28T09:00:00-08:00"),
      venue: "Founders Hall · Main Campus",
      finalDateLabel: "Fri · Nov 28, 2027",
      finalDayShort: "Nov 28",
      finalDaySub: "Friday · 2027",
      finalMetaLine: "Founders Hall · Main Campus",
      prizes: [
        {
          rank: "1st",
          placeLabel: "First Prize",
          amount: "2,500",
          title: "Gold Award",
          description: "Seed grant for top pitch.",
          featured: true,
        },
        {
          rank: "2nd",
          placeLabel: "Second Prize",
          amount: "1,000",
          title: "Silver Award",
          description: "Runner-up award.",
        },
        {
          rank: "3rd",
          placeLabel: "Third Prize",
          amount: "500",
          title: "Bronze Award",
          description: "Third place grant.",
        },
        {
          rank: "peoples_choice",
          placeLabel: "Audience vote",
          amount: "100",
          title: "Crowd Favorite",
          description: "Voted live by attendees.",
        },
      ],
      timeline: [
        {
          dateLabel: "Sept 1",
          subLabel: "Open",
          title: "Applications open",
          description: "Submit your idea and PDF deck.",
        },
        {
          dateLabel: "Nov 10",
          subLabel: "Deadline",
          title: "Applications close",
          description: "All entries due by 11:59pm PT.",
          highlight: true,
        },
        {
          dateLabel: "Nov 28",
          subLabel: "Final",
          title: "Live pitch day",
          description: "Top finalists pitch at Founders Hall.",
          highlight: true,
        },
      ],
      agenda: [{ time: "9:00am", title: "Welcome & pitches", highlight: true }],
      keynote: null,
      screeningRubric: DEFAULT_SCREENING_RUBRIC,
      finalRubric: DEFAULT_FINAL_RUBRIC,
      archivedFinalists: [],
      peoplesChoiceOpen: false,
      resultsPublished: false,
    })
    .onConflictDoNothing();

  await db
    .insert(tenantMemberships)
    .values({
      id: "tm_svc_demo_admin",
      tenantId: "tenant_sample_college",
      userId: adminId,
      role: "tenant_admin",
    })
    .onConflictDoNothing();

  console.log(
    chosenPassword
      ? "Demo seed complete. The demo accounts use the password in DEMO_PASSWORD."
      : `Demo seed complete. Password for all demo accounts, shown only now: ${DEMO_PASSWORD}`
  );
}

seedDemo()
  .catch((err) => {
    console.error("Demo seed failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
