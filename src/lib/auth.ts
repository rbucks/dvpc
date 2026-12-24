import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { sendEmail } from "@/lib/comms";

const RESERVED_AUTH_SEGMENTS = new Set([
  "login",
  "signup",
  "verify-phone",
  "forgot-password",
  "reset-password",
  "account",
  "platform",
  "invite",
  "api",
]);

function extractTenantSlugFromUrlString(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, "http://localhost:3000");
    const explicit = u.searchParams.get("tenant");
    if (explicit && /^[a-z0-9-]+$/i.test(explicit)) {
      return explicit.toLowerCase();
    }
    const nested =
      u.searchParams.get("callbackURL") ||
      u.searchParams.get("next") ||
      u.searchParams.get("redirectTo");
    if (nested) {
      const fromNested = extractTenantSlugFromUrlString(nested);
      if (fromNested) return fromNested;
    }
    const first = u.pathname.split("/").filter(Boolean)[0];
    if (
      first &&
      !RESERVED_AUTH_SEGMENTS.has(first.toLowerCase()) &&
      /^[a-z0-9-]+$/i.test(first)
    ) {
      return first.toLowerCase();
    }
  } catch {
    return null;
  }
  return null;
}

export async function resolveTenantIdFromAuthContext(
  url?: string,
  requestOrCtx?: Request | { request?: Request; headers?: Headers } | null
): Promise<string | null> {
  const req =
    requestOrCtx && "request" in requestOrCtx
      ? requestOrCtx.request
      : requestOrCtx instanceof Request
      ? requestOrCtx
      : undefined;
  const hdrs =
    requestOrCtx && "headers" in requestOrCtx ? requestOrCtx.headers : req?.headers;
  const slug =
    extractTenantSlugFromUrlString(url) ||
    extractTenantSlugFromUrlString(hdrs?.get("referer")) ||
    extractTenantSlugFromUrlString(req?.url);
  if (!slug) return null;
  const [tenant] = await db
    .select({ id: schema.tenants.id })
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, slug))
    .limit(1);
  return tenant?.id ?? null;
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
    },
  }),
  secret:
    process.env.BETTER_AUTH_SECRET ||
    "dev-insecure-better-auth-secret-32chars",
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
  trustedOrigins: [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://www.4cdpitch.com",
    "https://4cdpitch.com",
    ...(process.env.NEXT_PUBLIC_APP_URL ? [process.env.NEXT_PUBLIC_APP_URL] : []),
  ],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    requireEmailVerification: false,
    sendResetPassword: async ({ user, url }, request) => {
      const tenantId = await resolveTenantIdFromAuthContext(url, request);
      await sendEmail({
        tenantId,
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
    sendVerificationEmail: async ({ user, url }, request) => {
      const tenantId = await resolveTenantIdFromAuthContext(url, request);
      await sendEmail({
        tenantId,
        to: user.email,
        subject: "Verify your email — Pitch Competition Portal",
        text: `Hi ${user.name || "there"},\n\nPlease verify your email address so application receipts and competition updates reach your inbox:\n\n${url}\n`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0e1d2c">
          <h2 style="color:#1a3a6c;margin-top:0">Verify your email address</h2>
          <p>Hi ${user.name || "there"},</p>
          <p>Confirm your email address so application receipts and finalist announcements reach your inbox.</p>
          <p style="margin:24px 0"><a href="${url}" style="background:#01775b;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block">Verify Email →</a></p>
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
      sendMagicLink: async ({ email, url }, request) => {
        const tenantId = await resolveTenantIdFromAuthContext(url, request);
        await sendEmail({
          tenantId,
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

export type AuthSession = typeof auth.$Infer.Session;
