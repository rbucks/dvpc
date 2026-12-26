import { eq } from "drizzle-orm";
import { db } from "@/db";
import { phoneVerifications, user } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/*
 * When an account's real owner proves the address, whoever used it before loses their
 * sessions and then their phone number. A request to save a number that was already running holds
 * its session and the user row while it writes (see whileSignedIn in access.ts), so it
 * either finds its session gone and stops, or finishes first and has its result removed.
 */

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
