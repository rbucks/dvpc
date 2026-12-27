import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import { grantSeedAdmin } from "./seed-admin";
import { tenants } from "./schema";

/** pnpm db:admin <email>: makes a verified account super-admin and 4CD admin. */
async function main() {
  // Only from the command itself. A setting or a default could name the wrong person.
  const args = process.argv.slice(2);
  if (args.length !== 1 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args[0])) {
    throw new Error("Give one email address: pnpm db:admin you@college.edu");
  }
  const [email] = args;

  const [school] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.id, "tenant_4cd"));
  if (!school) throw new Error("This database has no competition data yet. Run: pnpm db:seed");

  const outcome = await grantSeedAdmin(email);
  if (outcome === "no_account") {
    throw new Error(
      `${email} has no account. Sign up with it on the site first, then run this again.`
    );
  }
  if (outcome === "unverified") {
    throw new Error(
      `${email} has not verified its address. Open the link in the verification email, then run this again.`
    );
  }
  console.log(`${email} is now a super-admin and a 4CD admin.`);
}

main()
  .catch((err) => {
    console.error(`No admin access was given. ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
