-- Data only, no schema change. Earlier versions stored password-reset, sign-in,
-- verification and invite links in the message log, where school admins read them.
-- Replaces the text of those rows. The original text cannot be recovered.
UPDATE "communication_logs"
SET "body" = '[Message text removed: it contained a private link]'
WHERE "body" ~* '/api/auth/|/invite/|token(=|%3D)';
--> statement-breakpoint
UPDATE "communication_logs"
SET "error_message" = '[Error text removed: it contained a private link]'
WHERE "error_message" ~* '/api/auth/|/invite/|token(=|%3D)';
--> statement-breakpoint
-- The school on these rows came from the requester, so it cannot be trusted.
UPDATE "communication_logs"
SET "tenant_id" = NULL
WHERE "channel" = 'email'
  AND ("subject" LIKE 'Reset your password%'
    OR "subject" LIKE 'Verify your email%'
    OR "subject" LIKE 'Your sign-in link%');
