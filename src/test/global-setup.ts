import { execFileSync } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgPort: number;
  }
}

export const TEMPLATE_DB = "dvpc_test_template";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Starts a throwaway Postgres cluster in the temp directory, listening only on
 * 127.0.0.1, and deletes it when the run ends. DATABASE_URL is never read.
 */
export default async function setup(project: TestProject) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dvpc-pg-"));
  const data = path.join(root, "data");
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: root, LC_ALL: "C" } as unknown as NodeJS.ProcessEnv;
  const run = (cmd: string, args: string[]) =>
    execFileSync(cmd, args, { env, stdio: "ignore" });

  const stop = () => {
    try {
      run("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
    } catch {
      // not running
    }
    fs.rmSync(root, { recursive: true, force: true });
  };

  try {
    run("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"]);
    run("pg_ctl", [
      "-D", data, "-w", "-l", path.join(root, "log"),
      "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off`,
      "start",
    ]);

    const admin = new Client(`postgresql://postgres@127.0.0.1:${port}/postgres`);
    await admin.connect();
    await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
    await admin.end();

    const pool = new Pool({
      connectionString: `postgresql://postgres@127.0.0.1:${port}/${TEMPLATE_DB}`,
    });
    await migrate(drizzle(pool), { migrationsFolder: path.resolve("drizzle") });
    await pool.end();
  } catch (err) {
    stop();
    throw new Error(
      "Database tests need local PostgreSQL binaries (initdb, pg_ctl) on PATH.",
      { cause: err }
    );
  }

  project.provide("pgPort", port);
  return stop;
}
