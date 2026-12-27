import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { after } from "next/server";
import { magicLink } from "better-auth/plugins";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import {
  authDatabase,
  mayCreateSession,
  verifyAndRecord,
  withPasswordProof,
} from "@/lib/auth-database";
import { canSendEmail, sendEmail } from "@/lib/comms";
import { html } from "@/lib/domain/email-html";
import { VERIFICATION_EMAIL_HEADER } from "@/lib/domain/email-record";
import { cleanName, MAX_NAME_LENGTH } from "@/lib/domain/names";
import { parseOptionalPhone } from "@/lib/domain/phone";
import { safeNextPath } from "@/lib/domain/safe-next";
import { SCHOOL_NOT_LISTED } from "@/lib/domain/schools";
import { keepLostAccess, noteLostAccess, withLostAccess } from "@/lib/lost-access";
import { clearPhone, deletePhoneCodes, NO_PHONE } from "@/lib/phone-lock";
import { isListedSchool } from "@/lib/schools";
import { authSecret, setting } from "@/lib/settings";
import { trustedOriginsFor } from "@/lib/trusted-origins";

/**
 * Deletes every password and session an account holds, then its phone number. Sessions
 * go again after the password: a sign-in that locked the password first has committed
 * its session by then (see auth-database.ts). Taking sessions before the password keeps
 * better-auth's own lock order, so this cannot deadlock with a password change. The
 * phone goes last, once no session is left that could add one (see phone-lock.ts).
 */
async function revokeAllAccess(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await noteLostAccess(tx, userId);
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    await tx.delete(schema.account).where(eq(schema.account.userId, userId));
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    await clearPhone(tx, userId);
  });
}

async function hasSessionFor(
  userId: string,
  headers: Headers | undefined
): Promise<boolean> {
  if (!headers) return false;
  const current = await auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  return current?.user.id === userId;
}

/** Sign-up and better-auth's own update route both take a name, so check both here. */
function withCleanName<T extends { name?: string }>(data: T): T {
  if (data.name === undefined) return data;
  // The update route passes on whatever it was sent, and a list would be stored as text.
  if (typeof data.name !== "string") {
    throw new APIError("BAD_REQUEST", { message: "Please enter your name." });
  }
  const name = cleanName(data.name);
  if (name === null) {
    throw new APIError("BAD_REQUEST", {
      message: `Please use a name of ${MAX_NAME_LENGTH} characters or fewer.`,
    });
  }
  return { ...data, name };
}

/**
 * The phone number typed at sign-up. It arrives as "phone", because "phoneNumber" is closed
 * to requests: the library's own update route would save it without the checks in
 * /api/account/profile.
 */
function phoneFromSignUp(body: unknown): { phoneNumber?: string | null } {
  const phone = (body as { phone?: unknown } | undefined)?.phone;
  if (phone === undefined) return {};
  const parsed = parseOptionalPhone(phone);
  if ("error" in parsed) throw new APIError("BAD_REQUEST", { message: parsed.error });
  return { phoneNumber: parsed.number };
}

/**
 * Stops an auth request whose return address could lead to another site. better-auth has a
 * check of its own, but lets "/..//evil.com" through and then sends people to "//evil.com"
 * when a link is out of date. It also refuses full addresses of other sites, so only the
 * path of a full address is checked here.
 */
function checkReturnAddress(sent: Record<string, unknown>) {
  for (const field of ["callbackURL", "errorCallbackURL", "newUserCallbackURL", "redirectTo"]) {
    const address = sent[field];
    if (address === undefined || address === null) continue;
    const path = String(address).replace(/^https?:\/\/[^/\\?#]+(?=\/|$)/i, "") || "/";
    if (typeof address !== "string" || !safeNextPath(path, "")) {
      throw new APIError("FORBIDDEN", { message: "That return address is not allowed." });
    }
  }
}

/**
 * Sign-up takes a school from the list, or none. The library's own update route takes none:
 * the account page saves through /api/account/profile, which lets someone keep an old text.
 */
async function checkSchool(path: string, school: unknown) {
  if (path === "/update-user" && school !== undefined) {
    throw new APIError("BAD_REQUEST", {
      message: "Please change your school on the account page.",
    });
  }
  if (path !== SIGN_UP_PATH || school === undefined || school === null || school === "") return;
  if (!(await isListedSchool(school))) {
    throw new APIError("BAD_REQUEST", { message: SCHOOL_NOT_LISTED });
  }
}

const SENDS_AN_EMAIL = new Set([
  "/request-password-reset",
  "/sign-in/magic-link",
  "/send-verification-email",
]);

/**
 * Without the email settings no address can get an email. Saying so before anything is
 * looked up gives every address the same answer, so it doesn't show who has an account.
 */
function checkEmailWorks(path: string) {
  if (!SENDS_AN_EMAIL.has(path) || canSendEmail()) return;
  console.error("[email] Not sent: the RESEND_API_KEY setting is missing.");
  throw new APIError("SERVICE_UNAVAILABLE", {
    message:
      "This site can't send emails right now, so nothing was sent. Please try again later or contact the organizers.",
    code: "EMAIL_UNAVAILABLE",
  });
}

/** The answer to someone whose email was tried and did not certainly go out. */
function emailNotSent(what: string, mayHaveArrived: boolean): APIError {
  return new APIError("BAD_GATEWAY", {
    message: mayHaveArrived
      ? `We couldn't confirm that the ${what} was sent. Check your inbox before you try again.`
      : `We couldn't send the ${what}. Please try again in a few minutes. If it keeps failing, contact the organizers.`,
    code: "EMAIL_NOT_SENT",
  });
}

/**
 * Sends an email once the answer has gone out, for requests where only an address with an
 * account gets one. Neither an error nor the time the email takes can then show who has an
 * account. `after` keeps the function running until it is done, up to the `maxDuration` of
 * the auth route; sendEmail gives up before that and records what happened.
 */
function sendAfterAnswer(email: Parameters<typeof sendEmail>[0]): void {
  after(async () => {
    await sendEmail(email);
  });
}

const SIGN_UP_PATH = "/sign-up/email";

/**
 * How the verification email of a sign-up went, if it did not go out. The library hides
 * this, as it should: the account exists either way. The answer carries it in a header.
 */
const signUpEmail = new AsyncLocalStorage<{ problem?: "failed" | "unknown" }>();

async function reportSignUpEmail(
  request: Request,
  answer: () => Promise<Response>
): Promise<Response> {
  if (!new URL(request.url).pathname.endsWith(SIGN_UP_PATH)) return answer();
  const email: { problem?: "failed" | "unknown" } = {};
  const response = await signUpEmail.run(email, answer);
  if (response.ok && email.problem) {
    response.headers.set(VERIFICATION_EMAIL_HEADER, email.problem);
  }
  return response;
}

// Runs before the library opens a transaction, so the school check may use the pool.
const checkRequest = createAuthMiddleware(async (ctx) => {
  checkReturnAddress({ ...ctx.query, ...ctx.body });
  checkEmailWorks(ctx.path);
  await checkSchool(ctx.path, ctx.body?.defaultCollege);
});

/*
 * None of the emails below contains the account's name. Anyone can sign up with someone
 * else's address and then have these sent to it, with any text they like as the name.
 */

// Auth emails are logged with no school: anyone can request one for any address,
// so nothing in the request may decide whose admins see that it was sent.
const NO_TENANT = null;

const MAGIC_LINK_PATH = "/magic-link/verify";

export const auth = betterAuth({
  database: authDatabase,
  hooks: { before: checkRequest },
  databaseHooks: {
    session: {
      create: {
        before: async (_session, ctx) => mayCreateSession(ctx?.path),
        after: async (session) => keepLostAccess(session),
      },
    },
    account: {
      delete: {
        // The magic-link plugin removes an unverified account's password by itself.
        before: async (account, ctx) => {
          if (ctx?.path === MAGIC_LINK_PATH) await noteLostAccess(db, account.userId);
        },
      },
    },
    user: {
      create: {
        before: async (data, ctx) => ({
          data: {
            ...withCleanName(data),
            ...(ctx?.path === SIGN_UP_PATH ? phoneFromSignUp(ctx.body) : {}),
          },
        }),
      },
      update: {
        // During a magic link the only account update is the one that marks an unverified
        // address as verified, after the plugin has deleted its passwords and sessions.
        // Clearing the number in that same update means the account is never verified
        // with someone else's number. The owner's session does not exist yet.
        before: async (data, ctx) => ({
          data: ctx?.path === MAGIC_LINK_PATH ? NO_PHONE : withCleanName(data),
        }),
        after: async (user, ctx) => {
          if (ctx?.path === MAGIC_LINK_PATH) await deletePhoneCodes(db, user.id);
        },
      },
    },
  },
  secret: authSecret(),
  baseURL: setting("BETTER_AUTH_URL", "http://localhost:3000"),
  trustedOrigins: trustedOriginsFor,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    password: { verify: verifyAndRecord },
    // Unverified accounts can sign in and apply, but hold no roles
    // (see getCurrentUser and getTenantUserRoles).
    requireEmailVerification: false,
    revokeSessionsOnPasswordReset: true,
    // The reset link went to the mailbox, so using it proves the address. The new
    // password is committed by now, so no more sessions can be opened with the old one;
    // clear any that were, before the address counts as verified.
    onPasswordReset: async ({ user }) => {
      await db.delete(schema.session).where(eq(schema.session.userId, user.id));
      await db.transaction(async (tx) => {
        // An owner who had already verified the address keeps their phone number.
        const [claimed] = await tx
          .update(schema.user)
          .set({ emailVerified: true, ...NO_PHONE, updatedAt: new Date() })
          .where(
            and(eq(schema.user.id, user.id), eq(schema.user.emailVerified, false))
          )
          .returning({ id: schema.user.id });
        if (claimed) await deletePhoneCodes(tx, user.id);
      });
    },
    sendResetPassword: async ({ user, url }) => {
      sendAfterAnswer({
        tenantId: NO_TENANT,
        to: user.email,
        subject: "Reset your password — Pitch Competition Portal",
        text: `Hello,\n\nClick the link below to reset your password:\n\n${url}\n\nIf you didn't request a password reset, you can safely ignore this email.`,
        html: html`<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
          <h2 style="color:#1a3a6c;margin-top:0">Reset your password</h2>
          <p>Hello,</p>
          <p>Click the button below to choose a new password for your Pitch Competition Portal account.</p>
          <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Reset Password →</a></p>
          <p style="font-size:13px;color:#6b7787">Or copy this link: ${url}</p>
        </div>`,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    // Anyone can sign up with someone else's address. If the browser opening the
    // link is not signed in to this account, the existing password and sessions may
    // belong to a stranger, so drop them before the address counts as verified.
    // (The magic-link plugin does the same for its own links.)
    beforeEmailVerification: async (user, request) => {
      if (await hasSessionFor(user.id, request?.headers)) return;
      await revokeAllAccess(user.id);
    },
    sendVerificationEmail: async ({ user, url }, request) => {
      const email = {
        tenantId: NO_TENANT,
        to: user.email,
        subject: "Verify your email — Pitch Competition Portal",
        text: `Hello,\n\nPlease verify your email address so application receipts and competition updates reach your inbox:\n\n${url}\n\nOpen this link in the browser you signed up with. If you open it anywhere else, we clear the password and any phone number for your security. You can set a new password with "Forgot password" and add the number again on your account page.\n`,
        html: html`<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
          <h2 style="color:#1a3a6c;margin-top:0">Verify your email address</h2>
          <p>Hello,</p>
          <p>Confirm your email address so application receipts and finalist announcements reach your inbox.</p>
          <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Verify Email →</a></p>
          <p style="font-size:13px;color:#6b7787">Open this link in the browser you signed up with. If you open it anywhere else, we clear the password and any phone number for your security. You can set a new password with "Forgot password" and add the number again on your account page.</p>
          <p style="font-size:13px;color:#6b7787">Or copy this link: ${url}</p>
        </div>`,
      };
      const signUp = signUpEmail.getStore();
      // Only the account's own holder is told how it went.
      if (!signUp && !(await hasSessionFor(user.id, request?.headers))) {
        return sendAfterAnswer(email);
      }
      const result = await sendEmail(email);
      if (result.ok) return;
      if (!signUp) throw emailNotSent("verification email", result.mayHaveArrived);
      signUp.problem = result.mayHaveArrived ? "unknown" : "failed";
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 120,
    customRules: {
      "/sign-in/email": {
        window: 60,
        max: 30,
      },
    },
  },
  user: {
    additionalFields: {
      phoneNumber: {
        type: "string",
        required: false,
        input: false,
      },
      phoneNumberVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      phoneVerifiedAt: {
        type: "date",
        required: false,
        input: false,
      },
      defaultCollege: {
        type: "string",
        required: false,
        input: true,
      },
      enrollmentType: {
        type: "string",
        required: false,
        input: true,
      },
      isSuperAdmin: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
    },
  },
  plugins: [
    magicLink({
      expiresIn: 60 * 15,
      sendMagicLink: async ({ email, url }) => {
        const result = await sendEmail({
          tenantId: NO_TENANT,
          to: email,
          subject: "Your sign-in link — Pitch Competition Portal",
          text: `Click the link below to sign in (valid for 15 minutes):\n\n${url}\n\nIf you didn't request this link, you can safely ignore this email.`,
          html: html`<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
            <h2 style="color:#1a3a6c;margin-top:0">Sign in to the Pitch Competition Portal</h2>
            <p>Click the button below to sign in. This link expires in 15 minutes.</p>
            <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Sign in →</a></p>
            <p style="font-size:13px;color:#6b7787">Or copy this link: ${url}</p>
          </div>`,
        });
        // Every address gets a link, with or without an account, so an error shows nothing.
        if (!result.ok) throw emailNotSent("sign-in link", result.mayHaveArrived);
      },
    }),
  ],
});

const handle = auth.handler;
auth.handler = (request) =>
  reportSignUpEmail(request, () =>
    withPasswordProof(() => withLostAccess(() => handle(request)))
  );

export type AuthSession = typeof auth.$Infer.Session;
