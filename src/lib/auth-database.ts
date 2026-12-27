import { AsyncLocalStorage } from "node:async_hooks";
import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { verifyPassword } from "better-auth/crypto";
import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/**
 * Password checks take tens of milliseconds, and an account can change hands during
 * one: its owner proves the address, which removes the password and sessions of
 * whoever signed up first. This file makes sure a sign-in, password change or signup
 * that was already running cannot leave access behind.
 *
 * The credential row (the account row holding the password) is the shared lock:
 * - A session based on a password is inserted in one transaction that first locks that
 *   row and requires it to hold the exact hash the request checked.
 * - Every revocation changes or deletes that row, and then deletes sessions in a later
 *   statement: revokeAllAccess, onPasswordReset, and better-auth's magic link.
 * If the insert gets the row first, the revocation waits and then deletes the session.
 * If the revocation gets it first, the hash no longer matches and nothing is inserted.
 *
 * Hashes are salted, so choosing the same password again still gives a different hash.
 */

/** The hash this request has checked a password against. */
const proof = new AsyncLocalStorage<{ checkedHash?: string }>();

/** Gives each auth request its own record of the password it checked. */
export function withPasswordProof<T>(run: () => Promise<T>): Promise<T> {
  return proof.run({}, run);
}

/** better-auth's own password check, which also records the hash that matched. */
export async function verifyAndRecord(input: {
  hash: string;
  password: string;
}): Promise<boolean> {
  const ok = await verifyPassword(input);
  const current = proof.getStore();
  if (ok && current) current.checkedHash = input.hash;
  return ok;
}

// The only ways to get a session without checking a stored password. Signup creates the
// account in the same transaction; the other two prove control of the mailbox.
const PASSWORDLESS_PATHS = new Set([
  "/sign-up/email",
  "/verify-email",
  "/magic-link/verify",
]);

/** Refuses a session that no password check or known passwordless path accounts for. */
export function mayCreateSession(path: string | undefined): boolean {
  return (
    proof.getStore()?.checkedHash !== undefined ||
    (path !== undefined && PASSWORDLESS_PATHS.has(path))
  );
}

/** Locks the user's credential and requires it to be the one this request checked. */
async function requireCurrentPassword(
  tx: Tx,
  userId: string,
  checkedHash: string,
  lock: "share" | "update"
): Promise<void> {
  const [credential] = await tx
    .select({ password: schema.account.password })
    .from(schema.account)
    .where(
      and(
        eq(schema.account.userId, userId),
        eq(schema.account.providerId, "credential")
      )
    )
    .for(lock);
  if (credential?.password !== checkedHash) {
    throw new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });
  }
}

type Adapter = ReturnType<ReturnType<typeof drizzleAdapter>>;

/**
 * The Drizzle adapter with the rule above on every session insert and password change.
 * Checks use the connection that does the write, so nothing holds a lock while waiting
 * for a second connection from the pool.
 */
export function authDatabase(options: BetterAuthOptions): Adapter {
  const adapterOn = (client: typeof db | Tx) =>
    drizzleAdapter(client, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
      // Signup, password reset and password change each commit as a whole.
      transaction: client === db,
    })(options);

  const guard = (
    adapter: Adapter,
    inTransaction: <T>(run: (tx: Tx, plain: Adapter) => Promise<T>) => Promise<T>
  ): Adapter => {
    const { create, update } = adapter;

    adapter.create = (async (args: Parameters<Adapter["create"]>[0]) => {
      const checkedHash = proof.getStore()?.checkedHash;
      if (args.model !== "session" || checkedHash === undefined) return create(args);
      return inTransaction(async (tx, plain) => {
        await requireCurrentPassword(tx, String(args.data.userId), checkedHash, "share");
        return plain.create(args);
      });
    }) as Adapter["create"];

    adapter.update = (async (args: Parameters<Adapter["update"]>[0]) => {
      const current = proof.getStore();
      const checkedHash = current?.checkedHash;
      const newHash = args.model === "account" ? args.update.password : undefined;
      if (typeof newHash !== "string" || !current || checkedHash === undefined) {
        return update(args);
      }
      return inTransaction(async (tx, plain) => {
        const [row] = await plain.findMany<{ userId: string }>({
          model: "account",
          where: args.where,
          limit: 1,
        });
        await requireCurrentPassword(tx, row?.userId ?? "", checkedHash, "update");
        const updated = await plain.update(args);
        // A session created later in this request rests on the new password.
        current.checkedHash = newHash;
        return updated;
      });
    }) as Adapter["update"];

    return adapter;
  };

  // Changed in place: better-auth keeps its schema check keyed by this object.
  const root = guard(adapterOn(db), (run) =>
    db.transaction((tx) => run(tx, adapterOn(tx)))
  );
  root.transaction = ((run: (trx: Adapter) => Promise<unknown>) =>
    db.transaction((tx) => {
      const plain = adapterOn(tx);
      return run(guard(adapterOn(tx), (inner) => inner(tx, plain)));
    })) as Adapter["transaction"];
  return root;
}
