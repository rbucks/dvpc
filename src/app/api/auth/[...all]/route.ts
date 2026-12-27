import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

/**
 * In seconds. Some emails are sent after the answer (see sendAfterAnswer in lib/auth.ts), and
 * that time counts too. Longer than EMAIL_TIMEOUT_MS, so a slow one still gets recorded.
 */
export const maxDuration = 60;

export const { GET, POST } = toNextJsHandler(auth);
