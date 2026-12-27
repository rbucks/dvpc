import { format } from "util";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { sql } from "drizzle-orm";
import { owner } from "@/db/owner";
import { db } from "./helpers";

/** The owner's commands (src/db/owner.ts), with the answer a test gives and a line that can break. */

export const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dvpc-owner-"));
/** The privacy page once the college has said how long records are kept. */
export const DECIDED = "# Privacy\n\nLast updated: [Q1]\n\n## How long we keep it\n\nWe keep it for a decided time.\n\n## Contact\n\n[Q8]";

export interface Options {
  /** What is typed at the first questions, in order: addresses, or a number of the list shown so far. */
  about?: (string | null | ((out: string) => string))[];
  /** What is typed at the confirmation, or null for a closed window. `during` runs while it waits. */
  answer?: string | null;
  during?: () => unknown;
  url?: string;
  privacy?: string;
}
export async function run(args: string[], { about = [], answer = null, during, url = process.env.DATABASE_URL, privacy = DECIDED }: Options = {}) {
  const lines: string[] = [];
  const questions: string[] = [];
  const asked: string[] = [];
  const code = await owner(args, {
    databaseUrl: url,
    folder,
    privacy,
    // Everything that is passed on, as the real console would show it.
    print: (...all: unknown[]) => void lines.push(format(...all)),
    ask: async (question) => {
      if (!/If all of this is right|can't be undone/.test(question)) {
        const typed = about[questions.push(question) - 1] ?? null;
        return typeof typed === "function" ? typed(lines.join("\n")) : typed;
      }
      asked.push(question);
      await during?.();
      return answer;
    },
  });
  return { code, out: lines.join("\n"), questions, asked };
}

/**
 * A line to the database that breaks when it carries `at`: "before" the database gets it, or
 * "after" the database has done it, so that only the reply is lost. "hold" keeps it back.
 */
export async function line() {
  const cut = { at: null as RegExp | null, how: "before" as "before" | "after" | "hold", happened: false, release: () => {} };
  const open = new Set<net.Socket>();
  let opened = 0;
  const target = new URL(process.env.DATABASE_URL!);
  const server = net.createServer((near) => {
    const far = net.connect(Number(target.port), "127.0.0.1");
    let deaf = false;
    open.add(near);
    opened++;
    const end = () => {
      open.delete(near);
      near.destroy();
      far.destroy();
    };
    for (const socket of [near, far]) socket.on("error", end).on("close", end);
    near.on("data", (data) => {
      if (!cut.at?.test(data.toString("latin1"))) return far.write(data);
      cut.at = null;
      cut.happened = true;
      if (cut.how === "hold") cut.release = () => far.write(data);
      else if (cut.how === "before") end();
      else {
        deaf = true;
        far.write(data);
      }
    });
    far.on("data", (data) => (deaf ? end() : near.write(data)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = new URL(target);
  url.port = String((server.address() as net.AddressInfo).port);
  return { cut, open, opened: () => opened, url: String(url), close: () => new Promise((r) => server.close(r)) };
}

/** The number in front of the line with this id. */
export const numberOf = (id: string) => (out: string) => new RegExp(`^ *(\\d+) +${id} ·`, "m").exec(out)?.[1] ?? "0";

export const TABLES = [
  "user", "account", "session", "verification", "phone_verifications", "tenants", "tenant_memberships", "cycles", "cycle_roles", "applications",
  "application_members", "deck_uploads", "screening_assignments", "screening_scores", "judge_scores", "judge_recusals", "audience_votes", "communication_logs",
];
export type Row = Record<string, unknown>;
/** Every row of every table. */
export async function everything() {
  const all: Record<string, Row[]> = {};
  for (const t of TABLES) all[t] = (await db.execute(sql.raw(`SELECT * FROM "${t}" ORDER BY id`))).rows as Row[];
  return all;
}
