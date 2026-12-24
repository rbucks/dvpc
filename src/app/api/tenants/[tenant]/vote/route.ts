import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, audienceVotes } from "@/db/schema";
import { getActiveCycleForTenant, getTenantBySlug } from "@/lib/session";
import { areFinalistsPublic } from "@/lib/domain/cycle";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";

export const runtime = "nodejs";

function getVoteSecret(): string {
  return (
    process.env.OTP_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "dev-insecure-vote-secret"
  );
}

function hashValue(val: string): string {
  return crypto
    .createHmac("sha256", getVoteSecret())
    .update(val)
    .digest("hex");
}

function signCookieValue(token: string): string {
  const sig = hashValue(`cookie:${token}`).slice(0, 24);
  return `${token}.${sig}`;
}

function verifyCookieValue(raw: string | undefined): string | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [token, sig] = parts;
  const expected = hashValue(`cookie:${token}`).slice(0, 24);
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  return token;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) {
    return NextResponse.json({ open: false, finalists: [], votedApplicationId: null });
  }
  if (!areFinalistsPublic(cycle)) {
    return NextResponse.json({
      open: false,
      cycleYear: cycle.year,
      cycleTitle: cycle.title,
      finalists: [],
      votedApplicationId: null,
    });
  }

  const finalistRows = await db
    .select({
      id: applications.id,
      businessName: applications.businessName,
      summary: applications.summary,
      college: applications.college,
      pitchOrder: applications.pitchOrder,
    })
    .from(applications)
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.cycleId, cycle.id),
        eq(applications.status, "finalist")
      )
    )
    .orderBy(asc(applications.pitchOrder), asc(applications.businessName));

  const finalists = await Promise.all(
    finalistRows.map(async (f, i) => {
      const members = await db
        .select({ fullName: applicationMembers.fullName })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, f.id));
      return {
        ...f,
        pitchOrder: f.pitchOrder ?? i + 1,
        founders: members.map((m) => m.fullName).join(", "),
      };
    })
  );

  const cookieStore = await cookies();
  const token = verifyCookieValue(cookieStore.get(`pc_voter_${cycle.id}`)?.value);
  let votedApplicationId: string | null = null;
  if (token) {
    const [existing] = await db
      .select({ applicationId: audienceVotes.applicationId })
      .from(audienceVotes)
      .where(
        and(
          eq(audienceVotes.cycleId, cycle.id),
          eq(audienceVotes.voterTokenHash, hashValue(token))
        )
      )
      .limit(1);
    votedApplicationId = existing?.applicationId ?? null;
  }

  return NextResponse.json({
    open: cycle.peoplesChoiceOpen,
    cycleYear: cycle.year,
    cycleTitle: cycle.title,
    finalists,
    votedApplicationId,
  });
}

const voteSchema = z.object({
  applicationId: z.string().min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle || !cycle.peoplesChoiceOpen || !areFinalistsPublic(cycle)) {
    return NextResponse.json(
      { error: "People's Choice voting is not open right now." },
      { status: 403 }
    );
  }

  let parsed: z.infer<typeof voteSchema>;
  try {
    parsed = voteSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid vote request." }, { status: 400 });
  }

  const [finalist] = await db
    .select({ id: applications.id, businessName: applications.businessName })
    .from(applications)
    .where(
      and(
        eq(applications.id, parsed.applicationId),
        eq(applications.cycleId, cycle.id),
        eq(applications.status, "finalist")
      )
    )
    .limit(1);

  if (!finalist) {
    return NextResponse.json({ error: "Finalist not found." }, { status: 404 });
  }

  const cookieStore = await cookies();
  const cookieName = `pc_voter_${cycle.id}`;
  let voterToken = verifyCookieValue(cookieStore.get(cookieName)?.value);
  let needSetCookie = false;
  if (!voterToken) {
    voterToken = crypto.randomBytes(24).toString("base64url");
    needSetCookie = true;
  }

  const voterTokenHash = hashValue(voterToken);
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  const ua = req.headers.get("user-agent") || "unknown";
  const ipHash = hashValue(`${cycle.id}:${ip}:${ua}`);

  const [existing] = await db
    .select({ applicationId: audienceVotes.applicationId })
    .from(audienceVotes)
    .where(
      and(
        eq(audienceVotes.cycleId, cycle.id),
        eq(audienceVotes.voterTokenHash, voterTokenHash)
      )
    )
    .limit(1);

  if (existing) {
    return NextResponse.json(
      {
        error: "You have already cast your People's Choice vote.",
        votedApplicationId: existing.applicationId,
      },
      { status: 409 }
    );
  }

  await db.insert(audienceVotes).values({
    id: newId("vote"),
    tenantId: tenant.id,
    cycleId: cycle.id,
    applicationId: finalist.id,
    voterTokenHash,
    ipHash,
  });

  const res = NextResponse.json({
    ok: true,
    votedApplicationId: finalist.id,
    businessName: finalist.businessName,
  });

  if (needSetCookie) {
    res.cookies.set(cookieName, signCookieValue(voterToken), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }

  return res;
}
