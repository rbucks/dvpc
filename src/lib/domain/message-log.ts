export const REMOVED_LINK = "[link removed]";

/** The only links kept in the message log. They carry no token. */
const DASHBOARD_PATH = /^\/[a-z0-9-]+\/dashboard$/;

function isSafeLink(raw: string): boolean {
  try {
    const u = new URL(raw);
    return DASHBOARD_PATH.test(u.pathname) && !u.search && !u.hash && !u.username;
  } catch {
    return false;
  }
}

/**
 * Removes links from text before it is stored in, or read from, the message log.
 * School admins read that log, and a reset, sign-in, verification or invite link
 * in it could be used by whoever sees it. Every link is removed unless it is a
 * plain dashboard link, so a new kind of email is safe by default.
 */
export function redactLinks(text: string): string {
  return text
    .replace(/https?:\S+/gi, (url) => (isSafeLink(url) ? url : REMOVED_LINK))
    .replace(/\S*(?:\/invite\/|\/api\/auth\/|token(?:=|%3D))\S*/gi, REMOVED_LINK);
}
