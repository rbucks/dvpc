import { NextRequest, NextResponse } from "next/server";

const SHORTHAND_PATHS = new Set([
  "/apply",
  "/dashboard",
  "/screen",
  "/judge",
  "/vote",
  "/admin",
]);

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const defaultSlug = (process.env.DEFAULT_TENANT_SLUG || "4cd").toLowerCase();

  // Redirect shorthand portal routes (/apply -> /4cd/apply)
  if (SHORTHAND_PATHS.has(pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = `/${defaultSlug}${pathname}`;
    return NextResponse.redirect(url);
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
