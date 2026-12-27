import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/db";
import { account, user, verification } from "@/db/schema";
import { newId } from "@/lib/id";
import type { Tx } from "@/lib/tenant-admins";

/*
 * Proving an address can remove the password and phone number typed before (see auth.ts).
 * The person who did it is told on the page they land on. What was removed is kept for that
 * one new session, in the table for emailed links: nothing is in the page's address or in
 * a cookie, and nobody without the session can ask for it. The value is the account's id,
 * so the owner's tools delete these rows with the account's other open links.
 */

const KEPT_FOR_MS = 24 * 60 * 60 * 1000;
const passwordKey = (sessionId: string) => `lost-password:${sessionId}`;
const phoneKey = (sessionId: string) => `lost-phone:${sessionId}`;

export interface LostAccess {
  password: boolean;
  phone: boolean;
}

/** What the request under way has removed, and from whom. */
const removed = new AsyncLocalStorage<Partial<LostAccess> & { userId?: string }>();

/** Gives each auth request its own record of what it removed. */
export function withLostAccess<T>(run: () => Promise<T>): Promise<T> {
  return removed.run({}, run);
}

/** Call before the password and phone number of an account are removed. */
export async function noteLostAccess(client: typeof db | Tx, userId: string): Promise<void> {
  const current = removed.getStore();
  if (!current) return;
  const [row] = await client
    .select({ phone: user.phoneNumber, password: account.password })
    .from(user)
    .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
    .where(eq(user.id, userId));
  current.userId = userId;
  current.password = Boolean(row?.password);
  current.phone = Boolean(row?.phone);
}

/** Keeps it for the session this request then opened. A failure must not stop a sign-in. */
export async function keepLostAccess(session: { id: string; userId: string }): Promise<void> {
  const current = removed.getStore();
  if (!current || current.userId !== session.userId) return;
  const identifiers = [
    ...(current.password ? [passwordKey(session.id)] : []),
    ...(current.phone ? [phoneKey(session.id)] : []),
  ];
  if (identifiers.length === 0) return;
  const expiresAt = new Date(Date.now() + KEPT_FOR_MS);
  await db
    .insert(verification)
    .values(
      identifiers.map((identifier) => ({ id: newId("lost"), identifier, value: session.userId, expiresAt }))
    )
    .catch(() => console.error("[auth] Could not keep what verifying an address removed."));
}

/** What this session's own link removed and is still missing, or null. */
export async function findLostAccess(session: {
  id: string;
  userId: string;
}): Promise<LostAccess | null> {
  const rows = await db
    .select({ identifier: verification.identifier })
    .from(verification)
    .where(
      and(
        inArray(verification.identifier, [passwordKey(session.id), phoneKey(session.id)]),
        eq(verification.value, session.userId),
        gt(verification.expiresAt, new Date())
      )
    );
  if (rows.length === 0) return null;
  const [now] = await db
    .select({ phone: user.phoneNumber, password: account.password })
    .from(user)
    .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
    .where(eq(user.id, session.userId));
  const lost = (key: string) => rows.some((r) => r.identifier === key);
  const password = lost(passwordKey(session.id)) && !now?.password;
  const phone = lost(phoneKey(session.id)) && !now?.phone;
  return password || phone ? { password, phone } : null;
}
