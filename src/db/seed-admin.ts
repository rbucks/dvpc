import { eq } from "drizzle-orm";
import { db } from "./index";
import { tenantMemberships, user as userTable } from "./schema";

/**
 * Makes the account with this address super-admin and 4CD admin. Anyone can sign
 * up with an address, so an account that has not verified it is refused.
 */
export async function grantSeedAdmin(
  rawEmail: string
): Promise<"granted" | "unverified" | "no_account"> {
  const email = rawEmail.toLowerCase().trim();
  const [account] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.email, email))
    .limit(1);

  if (!account) return "no_account";
  if (!account.emailVerified) return "unverified";

  await db
    .update(userTable)
    .set({ isSuperAdmin: true })
    .where(eq(userTable.id, account.id));
  await db
    .insert(tenantMemberships)
    .values({
      id: `tm_tenant_4cd_${account.id}`.slice(0, 48),
      tenantId: "tenant_4cd",
      userId: account.id,
      role: "tenant_admin",
    })
    .onConflictDoNothing();
  return "granted";
}
