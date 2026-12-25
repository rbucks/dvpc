CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "application_members" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"college" text DEFAULT '' NOT NULL,
	"is_lead" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "applications" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"cycle_id" text NOT NULL,
	"lead_user_id" text NOT NULL,
	"business_name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"idea_description" text DEFAULT '' NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"college" text DEFAULT '' NOT NULL,
	"enrollment_type" text DEFAULT 'credit' NOT NULL,
	"course_enrolled_confirmed" boolean DEFAULT false NOT NULL,
	"is_existing_business" boolean DEFAULT false NOT NULL,
	"under_revenue_cap_confirmed" boolean DEFAULT false NOT NULL,
	"is_repeat_entrant" boolean DEFAULT false NOT NULL,
	"new_concept_confirmed" boolean DEFAULT false NOT NULL,
	"ip_agreement_confirmed" boolean DEFAULT false NOT NULL,
	"initial_deck_url" text,
	"initial_deck_filename" text,
	"initial_deck_slide_count" integer,
	"external_deck_url" text,
	"final_deck_url" text,
	"final_deck_filename" text,
	"final_deck_slide_count" integer,
	"youtube_video_url" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"deadline_override_until" timestamp with time zone,
	"alternate_order" integer,
	"finalist_confirmed" boolean,
	"finalist_confirmed_at" timestamp with time zone,
	"pitch_order" integer,
	"award_rank" text,
	"is_peoples_choice_winner" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audience_votes" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"cycle_id" text NOT NULL,
	"application_id" text NOT NULL,
	"voter_token_hash" text NOT NULL,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "communication_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text,
	"channel" text NOT NULL,
	"provider" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cycle_roles" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"cycle_id" text NOT NULL,
	"user_id" text,
	"invited_email" text NOT NULL,
	"display_name" text,
	"title_or_affiliation" text,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_stand_in" boolean DEFAULT false NOT NULL,
	"invite_token" text,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "cycle_roles_invite_token_unique" UNIQUE("invite_token")
);
--> statement-breakpoint
CREATE TABLE "cycles" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"slug" text NOT NULL,
	"year" integer NOT NULL,
	"title" text NOT NULL,
	"subtitle" text DEFAULT 'The 4CD Pitch Competition' NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"phase" text DEFAULT 'upcoming' NOT NULL,
	"opens_at" timestamp with time zone,
	"deadline_at" timestamp with time zone,
	"finalists_announced_at" timestamp with time zone,
	"final_event_at" timestamp with time zone,
	"venue" text DEFAULT '' NOT NULL,
	"final_date_label" text DEFAULT '' NOT NULL,
	"final_day_short" text DEFAULT '' NOT NULL,
	"final_day_sub" text DEFAULT '' NOT NULL,
	"final_meta_line" text DEFAULT '' NOT NULL,
	"pitch_format_label" text DEFAULT '5 minutes to pitch, 5 minutes for questions' NOT NULL,
	"max_slides" integer DEFAULT 15 NOT NULL,
	"max_team_size" integer DEFAULT 5 NOT NULL,
	"max_finalists" integer DEFAULT 10 NOT NULL,
	"existing_business_cap_usd" integer DEFAULT 25000 NOT NULL,
	"prizes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"agenda" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"keynote" jsonb,
	"screening_rubric" jsonb NOT NULL,
	"final_rubric" jsonb NOT NULL,
	"archived_finalists" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"peoples_choice_open" boolean DEFAULT false NOT NULL,
	"results_published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_scores" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"cycle_id" text NOT NULL,
	"application_id" text NOT NULL,
	"judge_user_id" text NOT NULL,
	"scores" jsonb NOT NULL,
	"total_score" integer NOT NULL,
	"notes" text,
	"is_draft" boolean DEFAULT true NOT NULL,
	"submitted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"phone_number" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screening_assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"cycle_id" text NOT NULL,
	"application_id" text NOT NULL,
	"screener_user_id" text NOT NULL,
	"status" text DEFAULT 'assigned' NOT NULL,
	"recusal_reason" text,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screening_scores" (
	"id" text PRIMARY KEY NOT NULL,
	"assignment_id" text NOT NULL,
	"scores" jsonb NOT NULL,
	"total_score" integer NOT NULL,
	"notes" text,
	"applicant_feedback" text,
	"is_draft" boolean DEFAULT true NOT NULL,
	"submitted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "screening_scores_assignment_id_unique" UNIQUE("assignment_id")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "tenant_memberships" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"custom_domain" text,
	"theme" jsonb NOT NULL,
	"colleges" jsonb NOT NULL,
	"marketing_content" jsonb NOT NULL,
	"require_phone_verification" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tenants_custom_domain_unique" UNIQUE("custom_domain")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"phone_number" text,
	"phone_number_verified" boolean DEFAULT false NOT NULL,
	"phone_verified_at" timestamp with time zone,
	"city" text,
	"default_college" text,
	"enrollment_type" text,
	"is_super_admin" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_members" ADD CONSTRAINT "application_members_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_lead_user_id_user_id_fk" FOREIGN KEY ("lead_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audience_votes" ADD CONSTRAINT "audience_votes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audience_votes" ADD CONSTRAINT "audience_votes_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audience_votes" ADD CONSTRAINT "audience_votes_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_logs" ADD CONSTRAINT "communication_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_roles" ADD CONSTRAINT "cycle_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_roles" ADD CONSTRAINT "cycle_roles_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_roles" ADD CONSTRAINT "cycle_roles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_scores" ADD CONSTRAINT "judge_scores_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_scores" ADD CONSTRAINT "judge_scores_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_scores" ADD CONSTRAINT "judge_scores_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_scores" ADD CONSTRAINT "judge_scores_judge_user_id_user_id_fk" FOREIGN KEY ("judge_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_verifications" ADD CONSTRAINT "phone_verifications_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_assignments" ADD CONSTRAINT "screening_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_assignments" ADD CONSTRAINT "screening_assignments_cycle_id_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_assignments" ADD CONSTRAINT "screening_assignments_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_assignments" ADD CONSTRAINT "screening_assignments_screener_user_id_user_id_fk" FOREIGN KEY ("screener_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_scores" ADD CONSTRAINT "screening_scores_assignment_id_screening_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."screening_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_members_app_idx" ON "application_members" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "applications_tenant_cycle_idx" ON "applications" USING btree ("tenant_id","cycle_id");--> statement-breakpoint
CREATE INDEX "applications_lead_user_idx" ON "applications" USING btree ("lead_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audience_votes_cycle_voter_uq" ON "audience_votes" USING btree ("cycle_id","voter_token_hash");--> statement-breakpoint
CREATE INDEX "audience_votes_cycle_app_idx" ON "audience_votes" USING btree ("cycle_id","application_id");--> statement-breakpoint
CREATE INDEX "communication_logs_tenant_idx" ON "communication_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cycle_roles_cycle_email_role_uq" ON "cycle_roles" USING btree ("cycle_id","invited_email","role");--> statement-breakpoint
CREATE INDEX "cycle_roles_user_idx" ON "cycle_roles" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cycles_tenant_slug_uq" ON "cycles" USING btree ("tenant_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "judge_scores_cycle_app_judge_uq" ON "judge_scores" USING btree ("cycle_id","application_id","judge_user_id");--> statement-breakpoint
CREATE INDEX "phone_verifications_user_idx" ON "phone_verifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "screening_assignments_app_screener_uq" ON "screening_assignments" USING btree ("application_id","screener_user_id");--> statement-breakpoint
CREATE INDEX "screening_assignments_screener_idx" ON "screening_assignments" USING btree ("cycle_id","screener_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_memberships_tenant_user_uq" ON "tenant_memberships" USING btree ("tenant_id","user_id");