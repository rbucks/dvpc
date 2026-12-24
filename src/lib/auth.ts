import { betterAuth } from "better-auth";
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
import { sendEmail } from "@/lib/comms";
import { clearPhone, deletePhoneCodes, NO_PHONE } from "@/lib/phone-lock";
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

// Auth emails are logged with no school: anyone can request one for any address,
// so nothing in the request may decide whose admins see that it was sent.
const NO_TENANT = null;

const MAGIC_LINK_PATH = "/magic-link/verify";

export const auth = betterAuth({
  database: authDatabase,
  databaseHooks: {
    session: {
      create: { before: async (_session, ctx) => mayCreateSession(ctx?.path) },
    },
    user: {
      update: {
        // During a magic link the only account update is the one that marks an unverified
        // address as verified, after the plugin has deleted its passwords and sessions.
        // Clearing the number in that same update means the account is never verified
        // with someone else's number. The owner's session does not exist yet.
        before: async (_data, ctx) =>
          ctx?.path === MAGIC_LINK_PATH ? { data: NO_PHONE } : undefined,
        after: async (user, ctx) => {
          if (ctx?.path === MAGIC_LINK_PATH) await deletePhoneCodes(db, user.id);
        },
      },
    },
  },
  secret:
    process.env.BETTER_AUTH_SECRET ||
    "dev-insecure-better-auth-secret-32chars",
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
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
      await sendEmail({
        tenantId: NO_TENANT,
        to: user.email,
        subject: "Reset your password — Pitch Competition Portal",
        text: `Hi ${user.name || "there"},\n\nClick the link below to reset your password:\n\n${url}\n\nIf you didn't request a password reset, you can safely ignore this email.`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
          <h2 style="color:#1a3a6c;margin-top:0">Reset your password</h2>
          <p>Hi ${user.name || "there"},</p>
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
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({
        tenantId: NO_TENANT,
        to: user.email,
        subject: "Verify your email — Pitch Competition Portal",
        text: `Hi ${user.name || "there"},\n\nPlease verify your email address so application receipts and competition updates reach your inbox:\n\n${url}\n\nOpen this link in the browser you signed up with. If you open it anywhere else, we clear the password for your security, and you can set a new one with "Forgot password".\n`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
          <h2 style="color:#1a3a6c;margin-top:0">Verify your email address</h2>
          <p>Hi ${user.name || "there"},</p>
          <p>Confirm your email address so application receipts and finalist announcements reach your inbox.</p>
          <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Verify Email →</a></p>
          <p style="font-size:13px;color:#6b7787">Open this link in the browser you signed up with. If you open it anywhere else, we clear the password for your security, and you can set a new one with "Forgot password".</p>
          <p style="font-size:13px;color:#6b7787">Or copy this link: ${url}</p>
        </div>`,
      });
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
      city: {
        type: "string",
        required: false,
        input: true,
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
        await sendEmail({
          tenantId: NO_TENANT,
          to: email,
          subject: "Your sign-in link — Pitch Competition Portal",
          text: `Click the link below to sign in (valid for 15 minutes):\n\n${url}\n\nIf you didn't request this link, you can safely ignore this email.`,
          html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
            <h2 style="color:#1a3a6c;margin-top:0">Sign in to the Pitch Competition Portal</h2>
            <p>Click the button below to sign in. This link expires in 15 minutes.</p>
            <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Sign in →</a></p>
            <p style="font-size:13px;color:#6b7787">Or copy this link: ${url}</p>
          </div>`,
        });
      },
    }),
  ],
});

const handle = auth.handler;
auth.handler = (request) => withPasswordProof(() => handle(request));

export type AuthSession = typeof auth.$Infer.Session;
