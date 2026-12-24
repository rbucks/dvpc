import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { setting } from "@/lib/settings";
import * as schema from "./schema";

declare global {
  var __pgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString =
    setting("DATABASE_URL", "postgresql://localhost:5432/pitch4cd");
  const useSsl =
    connectionString.includes("sslmode=require") ||
    connectionString.includes("neon.tech");

  return new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

export const pool = globalThis.__pgPool ?? createPool();

if (process.env.NODE_ENV !== "production") {
  globalThis.__pgPool = pool;
}

export const db = drizzle(pool, { schema });
