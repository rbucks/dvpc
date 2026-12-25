ALTER TABLE "judge_scores" ADD COLUMN "judge_name" text;--> statement-breakpoint
-- Scores saved before this column existed. Judges still on the roster, active or not:
UPDATE "judge_scores" s SET "judge_name" = coalesce(r."display_name", r."invited_email")
FROM "cycle_roles" r
WHERE r."cycle_id" = s."cycle_id" AND r."user_id" = s."judge_user_id" AND r."role" = 'judge';--> statement-breakpoint
-- Judges already deleted from the roster. Only judges and organizers could save a score,
-- so anyone who is not an organizer was a judge. An organizer's own score never counted
-- unless they were also a judge, and that can no longer be known, so it is left out.
UPDATE "judge_scores" s SET "judge_name" = u."name"
FROM "user" u
WHERE u."id" = s."judge_user_id" AND s."judge_name" IS NULL AND NOT u."is_super_admin"
  AND NOT EXISTS (SELECT 1 FROM "tenant_memberships" m
    WHERE m."user_id" = u."id" AND m."tenant_id" = s."tenant_id")
  AND NOT EXISTS (SELECT 1 FROM "cycle_roles" a
    WHERE a."user_id" = u."id" AND a."tenant_id" = s."tenant_id" AND a."role" = 'admin');
