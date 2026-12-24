import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { sendEmail } from "@/lib/comms";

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
