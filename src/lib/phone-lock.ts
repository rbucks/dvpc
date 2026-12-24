import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { phoneVerifications, session, user } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/**
 * When an account's real owner proves the address, whoever used it before loses their
 * sessions and then their phone number. Phone requests that were already running must
 * not put a number or code back.
 *
 * The user row is the lock. A phone write takes it first and then checks that its own
 * session still exists. Clearing the phone happens after the sessions are deleted and
 * takes the same row before the codes. If the write goes first, clearing waits and
 * removes what it wrote. If the sessions
 * went first, the write finds none and stops.
 */
export async function whileSignedIn<T>(
  current: { id: string; userId: string },
  write: (tx: Tx) => Promise<T>
): Promise<T | null> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, current.userId))
      .for("no key update");
    const [alive] = await tx
      .select({ id: session.id })
      .from(session)
      .where(
        and(
          eq(session.id, current.id),
          eq(session.userId, current.userId),
          gt(session.expiresAt, new Date())
        )
      );
    return alive ? write(tx) : null;
  });
}

/** What an account's row holds once its phone number is removed. */
export const NO_PHONE = {
  phoneNumber: null,
  phoneNumberVerified: false,
  phoneVerifiedAt: null,
};

/** Deletes every code sent for an account, used or not. */
export async function deletePhoneCodes(client: typeof db | Tx, userId: string) {
  await client
    .delete(phoneVerifications)
    .where(eq(phoneVerifications.userId, userId));
}

/** Removes an account's number, its verified status and its codes. */
export async function clearPhone(tx: Tx, userId: string): Promise<void> {
  await tx
    .update(user)
    .set({ ...NO_PHONE, updatedAt: new Date() })
    .where(eq(user.id, userId));
  await deletePhoneCodes(tx, userId);
}
