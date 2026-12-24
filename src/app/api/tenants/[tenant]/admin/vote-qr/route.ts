import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { getTenantBySlug } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
  const voteUrl = `${origin}/${tenant.slug}/vote`;

  const svg = await QRCode.toString(voteUrl, {
    type: "svg",
    margin: 2,
    width: 320,
    color: {
      dark: tenant.theme.secondary || "#1a3a6c",
      light: "#ffffff",
    },
  });

  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "no-store",
    },
  });
}
