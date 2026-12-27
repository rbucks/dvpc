import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  boolean,
  customType,
  timestamp,
  integer,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import type { RubricCriterion } from "@/lib/domain/rubric";
import type {
  TenantCollege,
  TenantMarketingContent,
  TenantTheme,
} from "@/lib/domain/tenant";

/**
 * The app's own link to an uploaded deck (/api/uploads/...). Older versions saved a public
 * storage link here. Such a link opens for anyone, so it reads as "no deck" everywhere.
 */
const deckLink = customType<{ data: string | null; driverData: string }>({
  dataType: () => "text",
  fromDriver: (value) => (/^\/(?!\/)/.test(value) ? value : null),
});

// ---------- JSON Column Types ----------

export type CyclePhase =
  | "upcoming"
  | "open"
  | "screening"
  | "mentoring"
  | "final"
  | "completed";

export type ApplicationStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "finalist"
  | "alternate"
  | "not_selected"
  | "withdrawn";

export type DecisionEmailKind = "finalist" | "promoted" | "alternate" | "not_selected";

/** What happened to an email that can be sent again. */
export interface EmailRecord {
  /** "failed" means it was certainly not delivered; "unknown" means it may have been. */
  status: "sending" | "sent" | "failed" | "unknown";
  /** When sending started (ISO date). */
  at: string;
  attempt: string;
  key: string;
}

/** The last email about a team's finalist, alternate or not-selected status. */
export interface DecisionEmail extends EmailRecord {
  kind: DecisionEmailKind;
}

export type AwardRank = "1st" | "2nd" | "3rd" | "peoples_choice";

export interface CyclePrize {
  rank: string;
  placeLabel: string;
  amount: string;
  title: string;
  description: string;
  sponsorName?: string;
  sponsorLogoUrl?: string;
  sponsorWanted?: boolean;
  featured?: boolean;
}

export interface CycleTimelineItem {
  dateLabel: string;
  subLabel: string;
  title: string;
  description: string;
  highlight?: boolean;
}

export interface CycleAgendaItem {
  time: string;
  title: string;
  detail?: string;
  highlight?: boolean;
}

export interface CycleKeynote {
  name: string;
  role: string;
  photoUrl?: string;
  photoWebpUrl?: string;
}

export interface ArchivedFinalistEntry {
  teamName: string;
  badge: string;
  awardKind?: "winner-1" | "winner-2" | "winner-3" | "winner-pc" | "finalist";
  /** A second award, for a team that won a place and People's Choice. */
  secondBadge?: string;
  description: string;
  founders: string;
  collegeOrCity?: string;
}

// ---------- Better Auth Core Tables ----------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // Custom profile & phone OTP fields
  phoneNumber: text("phone_number"),
  phoneNumberVerified: boolean("phone_number_verified").notNull().default(false),
  phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
  /** No longer asked for, shown or saved. Kept so that older versions still run. */
  city: text("city"),
  defaultCollege: text("default_college"),
  enrollmentType: text("enrollment_type"),
  isSuperAdmin: boolean("is_super_admin").notNull().default(false),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", {
    withTimezone: true,
  }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
    withTimezone: true,
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Phone OTP Verification ----------

export const phoneVerifications = pgTable(
  "phone_verifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    phoneNumber: text("phone_number").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("phone_verifications_user_idx").on(t.userId, t.createdAt)]
);

// ---------- Schools to choose from at sign-up ----------

/** One list for the whole site. Accounts store the name (see src/lib/schools.ts). */
export const schoolOptions = pgTable(
  "school_options",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("school_options_name_uq").on(sql`lower(${t.name})`)]
);

// ---------- Multi-Tenant Organization & Membership ----------

export const tenants = pgTable(
  "tenants",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    shortName: text("short_name").notNull(),
    customDomain: text("custom_domain").unique(),
    theme: jsonb("theme").$type<TenantTheme>().notNull(),
    colleges: jsonb("colleges").$type<TenantCollege[]>().notNull(),
    marketingContent: jsonb("marketing_content")
      .$type<TenantMarketingContent>()
      .notNull(),
    requirePhoneVerification: boolean("require_phone_verification")
      .notNull()
      .default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  }
);

export const tenantMemberships = pgTable(
  "tenant_memberships",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<"tenant_admin" | "member">().notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tenant_memberships_tenant_user_uq").on(t.tenantId, t.userId),
  ]
);

// ---------- Competition Cycles ----------

export const cycles = pgTable(
  "cycles",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    year: integer("year").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle").notNull().default("The 4CD Pitch Competition"),
    isActive: boolean("is_active").notNull().default(false),
    phase: text("phase").$type<CyclePhase>().notNull().default("upcoming"),
    opensAt: timestamp("opens_at", { withTimezone: true }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    finalistsAnnouncedAt: timestamp("finalists_announced_at", {
      withTimezone: true,
    }),
    finalEventAt: timestamp("final_event_at", { withTimezone: true }),
    venue: text("venue").notNull().default(""),
    finalDateLabel: text("final_date_label").notNull().default(""),
    finalDayShort: text("final_day_short").notNull().default(""),
    finalDaySub: text("final_day_sub").notNull().default(""),
    finalMetaLine: text("final_meta_line").notNull().default(""),
    pitchFormatLabel: text("pitch_format_label")
      .notNull()
      .default("5 minutes to pitch, 5 minutes for questions"),
    maxSlides: integer("max_slides").notNull().default(15),
    maxTeamSize: integer("max_team_size").notNull().default(5),
    maxFinalists: integer("max_finalists").notNull().default(10),
    existingBusinessCapUsd: integer("existing_business_cap_usd")
      .notNull()
      .default(25000),
    prizes: jsonb("prizes").$type<CyclePrize[]>().notNull().default([]),
    timeline: jsonb("timeline").$type<CycleTimelineItem[]>().notNull().default([]),
    agenda: jsonb("agenda").$type<CycleAgendaItem[]>().notNull().default([]),
    keynote: jsonb("keynote").$type<CycleKeynote | null>(),
    screeningRubric: jsonb("screening_rubric").$type<RubricCriterion[]>().notNull(),
    finalRubric: jsonb("final_rubric").$type<RubricCriterion[]>().notNull(),
    archivedFinalists: jsonb("archived_finalists")
      .$type<ArchivedFinalistEntry[]>()
      .notNull()
      .default([]),
    peoplesChoiceOpen: boolean("peoples_choice_open").notNull().default(false),
    resultsPublished: boolean("results_published").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cycles_tenant_slug_uq").on(t.tenantId, t.slug)]
);

// ---------- Per-Cycle Roles & Invites ----------

export const cycleRoles = pgTable(
  "cycle_roles",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    invitedEmail: text("invited_email").notNull(),
    displayName: text("display_name"),
    titleOrAffiliation: text("title_or_affiliation"),
    role: text("role").$type<"screener" | "judge" | "admin">().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    isStandIn: boolean("is_stand_in").notNull().default(false),
    inviteToken: text("invite_token").unique(),
    /**
     * Who sent the invite. Empty on invites from before this was recorded, and after the
     * sender's account is deleted. An unaccepted admin invite without it cannot be used.
     */
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    /** The invite's last email. Empty on invites from before this was recorded, and once accepted. */
    inviteEmail: jsonb("invite_email").$type<EmailRecord>(),
  },
  (t) => [
    uniqueIndex("cycle_roles_cycle_email_role_uq").on(
      t.cycleId,
      t.invitedEmail,
      t.role
    ),
    index("cycle_roles_user_idx").on(t.userId),
  ]
);

// ---------- Applications & Team Members ----------

export const applications = pgTable(
  "applications",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    leadUserId: text("lead_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    businessName: text("business_name").notNull(),
    summary: text("summary").notNull().default(""),
    ideaDescription: text("idea_description").notNull().default(""),
    rationale: text("rationale").notNull().default(""),
    college: text("college").notNull().default(""),
    enrollmentType: text("enrollment_type").notNull().default("credit"),
    courseEnrolledConfirmed: boolean("course_enrolled_confirmed")
      .notNull()
      .default(false),
    isExistingBusiness: boolean("is_existing_business").notNull().default(false),
    underRevenueCapConfirmed: boolean("under_revenue_cap_confirmed")
      .notNull()
      .default(false),
    isRepeatEntrant: boolean("is_repeat_entrant").notNull().default(false),
    newConceptConfirmed: boolean("new_concept_confirmed").notNull().default(false),
    ipAgreementConfirmed: boolean("ip_agreement_confirmed")
      .notNull()
      .default(false),
    initialDeckUrl: deckLink("initial_deck_url"),
    initialDeckFilename: text("initial_deck_filename"),
    initialDeckSlideCount: integer("initial_deck_slide_count"),
    externalDeckUrl: text("external_deck_url"),
    finalDeckUrl: deckLink("final_deck_url"),
    finalDeckFilename: text("final_deck_filename"),
    finalDeckSlideCount: integer("final_deck_slide_count"),
    youtubeVideoUrl: text("youtube_video_url"),
    status: text("status").$type<ApplicationStatus>().notNull().default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    deadlineOverrideUntil: timestamp("deadline_override_until", {
      withTimezone: true,
    }),
    alternateOrder: integer("alternate_order"),
    finalistConfirmed: boolean("finalist_confirmed"),
    finalistConfirmedAt: timestamp("finalist_confirmed_at", {
      withTimezone: true,
    }),
    pitchOrder: integer("pitch_order"),
    awardRank: text("award_rank").$type<AwardRank | null>(),
    isPeoplesChoiceWinner: boolean("is_peoples_choice_winner")
      .notNull()
      .default(false),
    decisionEmail: jsonb("decision_email").$type<DecisionEmail>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("applications_tenant_cycle_idx").on(t.tenantId, t.cycleId),
    index("applications_lead_user_idx").on(t.leadUserId),
  ]
);

export const applicationMembers = pgTable(
  "application_members",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    college: text("college").notNull().default(""),
    isLead: boolean("is_lead").notNull().default(false),
  },
  (t) => [index("application_members_app_idx").on(t.applicationId)]
);

// ---------- Round 1: Screening ----------

/**
 * Permission to upload one deck, given before the file is sent straight to storage. It is
 * used up when the file is attached. An entry has at most one for each kind of deck, so a
 * new upload replaces one that was never finished.
 */
export const deckUploads = pgTable(
  "deck_uploads",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"initial" | "final">().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("deck_uploads_app_kind_uq").on(t.applicationId, t.kind)]
);

export const screeningAssignments = pgTable(
  "screening_assignments",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    screenerUserId: text("screener_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<"assigned" | "recused">()
      .notNull()
      .default("assigned"),
    recusalReason: text("recusal_reason"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("screening_assignments_app_screener_uq").on(
      t.applicationId,
      t.screenerUserId
    ),
    index("screening_assignments_screener_idx").on(t.cycleId, t.screenerUserId),
  ]
);

export const screeningScores = pgTable("screening_scores", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id")
    .notNull()
    .unique()
    .references(() => screeningAssignments.id, { onDelete: "cascade" }),
  scores: jsonb("scores").$type<Record<string, number>>().notNull(),
  totalScore: integer("total_score").notNull(),
  notes: text("notes"),
  applicantFeedback: text("applicant_feedback"),
  isDraft: boolean("is_draft").notNull().default(true),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Round 2: Live Final Judging (Strictly Isolated from Round 1) ----------

export interface JudgeDraft {
  scores: Record<string, number>;
  totalScore: number;
  notes: string | null;
}

export const judgeScores = pgTable(
  "judge_scores",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    judgeUserId: text("judge_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    scores: jsonb("scores").$type<Record<string, number>>().notNull(),
    totalScore: integer("total_score").notNull(),
    notes: text("notes"),
    isDraft: boolean("is_draft").notNull().default(true),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /**
     * Changes saved after submitting. The submitted score above still counts until the
     * judge submits again, which clears this. Empty for a score never submitted: that one
     * is a draft itself.
     */
    draft: jsonb("draft").$type<JudgeDraft>(),
    /**
     * The judge's name from the roster, kept when they are removed or deactivated so that
     * their submitted scores still count under it. Not used while they are active.
     */
    judgeName: text("judge_name"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("judge_scores_cycle_app_judge_uq").on(
      t.cycleId,
      t.applicationId,
      t.judgeUserId
    ),
  ]
);

/** A judge who has stepped back from one team. It outlives the judge's roster entry. */
export const judgeRecusals = pgTable(
  "judge_recusals",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    judgeUserId: text("judge_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    /** Whether a submitted score was deleted. Empty if made before this was recorded. */
    removedScore: boolean("removed_score"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("judge_recusals_app_judge_uq").on(t.applicationId, t.judgeUserId)]
);

// ---------- Public People's Choice Audience Voting ----------

export const audienceVotes = pgTable(
  "audience_votes",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycles.id, { onDelete: "cascade" }),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    voterTokenHash: text("voter_token_hash").notNull(),
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("audience_votes_cycle_voter_uq").on(t.cycleId, t.voterTokenHash),
    index("audience_votes_cycle_app_idx").on(t.cycleId, t.applicationId),
  ]
);

// ---------- Communication Logs (Email + SMS OTP Dev Inspector) ----------

export const communicationLogs = pgTable(
  "communication_logs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").references(() => tenants.id, {
      onDelete: "set null",
    }),
    channel: text("channel").$type<"email" | "sms">().notNull(),
    provider: text("provider").notNull(),
    recipient: text("recipient").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status").$type<"sent" | "logged" | "failed">().notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("communication_logs_tenant_idx").on(t.tenantId, t.createdAt)]
);
