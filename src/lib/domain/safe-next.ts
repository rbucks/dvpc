/** Only used to resolve a path. Nothing is ever sent there. */
const HERE = "https://this-site.invalid";

const looksElsewhere = (path: string) =>
  !path.startsWith("/") || path.startsWith("//") || /[\\\p{Cc}]/u.test(path);

/**
 * The page to open after sign-in, sign-up or phone verification. Returns `next` only if it
 * is a path on this site, and otherwise `fallback`.
 *
 * Browsers ignore tabs and line breaks in an address and read "\" as "/", so "/\evil.com"
 * leads to another site just like "//evil.com" does. Anything that would be such an address
 * now, after dots like "/.." are resolved, or after decoding is refused.
 */
export function safeNextPath(next: unknown, fallback: string): string {
  if (typeof next !== "string" || looksElsewhere(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, HERE);
  } catch {
    return fallback;
  }
  let path = url.pathname;
  // Each round removes one layer of encoding, so this ends.
  for (;;) {
    if (url.origin !== HERE || looksElsewhere(path)) return fallback;
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return fallback;
    }
    if (decoded === path) break;
    path = decoded;
  }
  return url.pathname + url.search + url.hash;
}
