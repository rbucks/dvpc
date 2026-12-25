import { NextRequest, NextResponse } from "next/server";
import {
  parseTenantHostMap,
  resolveShorthandRedirect,
} from "@/lib/domain/tenant";

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const hostMap = parseTenantHostMap(process.env.TENANT_HOST_MAP);

  const decision = resolveShorthandRedirect({ pathname, host, hostMap });

  if (decision.action === "redirect") {
    const url = req.nextUrl.clone();
    url.pathname = decision.pathname;
    return NextResponse.redirect(url);
  }

  if (decision.action === "rewrite_resolver") {
    const url = req.nextUrl.clone();
    const originalSearch = req.nextUrl.search;
    url.pathname = "/api/tenant-redirect";
    url.search = "";
    url.searchParams.set("to", decision.targetPath);
    if (originalSearch) {
      url.searchParams.set("qs", originalSearch);
    }
    return NextResponse.rewrite(url);
  }

  // Note: "/" is rendered directly by src/app/page.tsx which resolves the host
  // custom domain from Postgres (or falls back to DEFAULT_TENANT_SLUG).
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api|assets|slides|flyers|print|favicon.ico|.*\\..*).*)",
  ],
};
