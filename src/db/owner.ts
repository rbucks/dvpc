import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { Client, escapeLiteral as lit } from "pg";
import { openMarks } from "../lib/domain/legal-text";

/*
 * What the owner does by hand on the live database (RUNBOOK.md, sections 4, 7 and 10):
 * pnpm db:owner <job>. Only src/db/owner-cli.ts uses this file, never the site.
 *
 * The command holds only the job. The shell would run parts of a stranger's address, so the
 * tool asks for it. What is typed or pasted while it runs never reaches the shell.
 *
 * Every change goes the same way. It reads and shows, closes the connection, and waits for a
 * typed answer. Then one transaction on a new connection locks the tables, reads the same rows
 * again, changes them only if nothing is different, and checks every other row before COMMIT.
 */

export interface Io {
  databaseUrl: string | undefined;
  /** The folder for copies and lists of decks. */
  folder: string;
  /** The text of the privacy page. It must say how long records are kept before anything is deleted. */
  privacy: string;
  print(line: string): void;
  /** Null when there is no answer. */
  ask(question: string): Promise<string | null>;
}

const JOBS = [
  "look", "copy", "address", "delete account", "delete keep-scores", "delete teams", "delete entry", "decks", "decks delete",
  "leftovers", "leftovers cities", "leftovers texts", "leftovers codes", "leftovers marks", "leftovers numbers", "recusals", "recusals undo",
];

/** Every table a job can touch, with the words for its rows. They are locked in this order. */
export const TABLES = {
  tenants: "schools",
  cycles: "years",
  user: "account",
  account: "password",
  session: "sign-ins",
  verification: "open links",
  phone_verifications: "records of phone codes",
  tenant_memberships: "school admin rights",
  cycle_roles: "roles and invites",
  applications: "entries",
  application_members: "lines in team lists",
  deck_uploads: "unfinished uploads",
  screening_assignments: "reviews in screening",
  screening_scores: "screening scores",
  judge_scores: "final scores",
  judge_recusals: "recusals in the final",
  audience_votes: "People's Choice votes",
  communication_logs: "emails and texts in the log",
} as const;
type Table = keyof typeof TABLES;
/** Rows of each table, as an SQL condition. */
type Rows = Partial<Record<Table, string>>;
type Row = Record<string, string | number | boolean | null>;
type Query = (sql: string) => Promise<Row[]>;
interface Entry {
  id: string;
  links: string[];
}
interface Plan {
  shown: string[];
  /** Why this can't be done now. */
  stop?: string;
  deleted?: Rows;
  changed?: Rows;
  steps: string[];
  question: string;
  answer: string;
  /** Entries that go, whose decks must be on the list first. */
  entries?: Entry[];
  done: string;
  /** How to find out what happened when the connection breaks during COMMIT. */
  lookUp: string;
}

/** Its message may be shown. Any other error can name the database or repeat its data. */
class Stop extends Error {}
const NOTHING = "Nothing was changed.";

const plain = (text: unknown) => String(text ?? "").trim().toLowerCase();
const isAddress = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
/** Names come from strangers: no control characters in the owner's Terminal. */
const clean = (text: unknown) => String(text ?? "").replace(/\p{C}/gu, "?");
const list = (parts: unknown[]) => `  ${parts.filter((p) => p !== null && p !== "").map(clean).join(" · ")}`;
const code = (error: unknown) => {
  const found = String((error as { code?: unknown })?.code ?? "");
  return /^\w{1,40}$/.test(found) ? ` (${found})` : "";
};

// ---------- Asking ----------

/** One line, without the spaces and line breaks around it. A paste with more lines is no answer. */
async function askLine(io: Io, question: string) {
  const typed = String((await io.ask(`\n${question}, then press Return: `)) ?? "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (!typed) throw new Stop(`There was no answer. ${NOTHING}`);
  if (/[\r\n]/.test(typed)) throw new Stop(`That was more than one line. ${NOTHING} Run the command again and paste only one.`);
  return typed;
}

/** Says in words which characters of an address are not ordinary ones, and where. */
export function unusual(typed: string) {
  const at = [...typed].lastIndexOf("@");
  const found = [...typed].flatMap((c, i) => {
    if (/[!-~]/.test(c)) return [];
    const where = at < 0 ? `Character ${i + 1}` : i < at ? `Character ${i + 1} of the part before the @` : `Character ${i - at} of the part after the @`;
    const alphabet = ["Cyrillic", "Greek", "Armenian"].find((name) => new RegExp(`\\p{Script=${name}}`, "u").test(c));
    return `  ${where}: ${
      /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(c) ? "a space or an invisible character."
      : /\p{M}/u.test(c) ? "an accent that is added to the character before it."
      : /\p{Script=Latin}/u.test(c) ? `"${c}", a letter with an accent or in a special form, not one of a to z.`
      : /\p{L}/u.test(c) ? `"${c}", a letter of ${alphabet ? `the ${alphabet}` : "another"} alphabet. It can look just like an ordinary letter.`
      : `"${c}", a special sign. It can look just like an ordinary one.`}`;
  });
  if (/@(.*\.)?xn--/i.test(typed)) found.push('  The part after the @ has "xn--". That stands for letters that are not a to z.');
  if (found.length === 0) return [];
  const marked = [...typed].map((c) => (/[!-~]/.test(c) ? c : `[${/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(c) ? "?" : c}]`)).join("");
  return ["LOOK CLOSELY. This address has unusual characters, here in brackets:", `  ${marked}`, ...found, "It may only look like the right address. If you didn't expect this, stop here and ask the developer."];
}

async function askAddress(io: Io, question: string) {
  const typed = await askLine(io, `${question} Type or paste it`);
  io.print([`You gave: ${clean(plain(typed))}`, ...unusual(typed), ""].join("\n"));
  if (!isAddress(plain(typed))) throw new Stop(`This is not an email address. ${NOTHING}`);
  return plain(typed);
}

/** The row the owner picks from a numbered list. */
async function choose(io: Io, rows: Row[], line: (r: Row) => string, none: string) {
  if (rows.length === 0) throw new Stop(`${none} ${NOTHING}`);
  rows.forEach((r, i) => io.print(`${String(i + 1).padStart(3)}${line(r)}`));
  const typed = await askLine(io, "Which one? Type the number at the start of its line");
  const row = /^[1-9]\d*$/.test(typed) ? rows[Number(typed) - 1] : undefined;
  if (!row) throw new Stop(`That is not one of the numbers. ${NOTHING}`);
  return String(row.id);
}

const WHOSE = "Whose address?";

const PASTE = { start: "\x1b[200~", end: "\x1b[201~" };
/**
 * Reads the keyboard from the start of the command to its end. What comes while nothing is
 * asked is thrown away. A paste is one answer, however many lines it has.
 */
export function keyboard(input: NodeJS.ReadableStream & { setRawMode?(on: boolean): unknown }, output: { write(text: string): unknown }, quit: () => void) {
  let give: ((answer: string | null) => void) | null = null;
  let [typed, begun, pasting] = ["", "", false];
  let entered: NodeJS.Timeout | undefined;
  let last = Date.now();
  const QUIET = 200;
  const finish = (answer: string | null) => {
    clearTimeout(entered);
    entered = undefined;
    output.write("\n");
    give?.(answer);
    give = null;
  };
  input.setRawMode?.(true);
  input.setEncoding("utf8");
  // Terminal then says where a paste begins and ends.
  output.write("\x1b[?2004h");
  input.on("end", () => give && finish(null));
  input.on("data", (data) => {
    last = Date.now();
    const text = begun + data;
    begun = /\x1b(\[[\d;]*)?$/.exec(text)?.[0] ?? "";
    for (const key of text.slice(0, text.length - begun.length).match(/\x1b(\[[\d;]*[A-Za-z~]|O?.)|[^]/gu) ?? []) {
      if (key === PASTE.start || key === PASTE.end) pasting = key === PASTE.start;
      else if (key === "\x03" && !pasting) {
        if (!give) return quit();
        return finish(null);
      } else if (!give) continue;
      else if (/[\r\n]/.test(key)) {
        typed += "\n";
        if (pasting) output.write("⏎");
        // Without the marks, the other lines of a paste follow at once. They belong to this answer.
        else entered ??= setTimeout(() => finish(typed), QUIET);
      } else if (!pasting && /[\x7f\b]/.test(key)) {
        if (typed) output.write("\b \b");
        typed = [...typed].slice(0, -1).join("");
      } else if (pasting || !/^[\0-\x1f]/.test(key)) {
        typed += key;
        output.write(clean(key));
      }
    }
    entered?.refresh();
  });
  return {
    ask: (question: string) => new Promise<string | null>((resolve) => {
      output.write(question);
      typed = "";
      give = resolve;
    }),
    /** Also takes what was still on its way, so that the shell doesn't get it. */
    async close() {
      last = Date.now();
      while (Date.now() - last < QUIET) await new Promise((r) => setTimeout(r, 20));
      output.write("\x1b[?2004l");
      input.setRawMode?.(false);
      input.pause();
    },
  };
}

// ---------- The database ----------

function connection(io: Io) {
  const text = io.databaseUrl ?? "";
  if (!/^postgres(ql)?:\/\//.test(text) || !URL.canParse(text)) {
    throw new Stop(`No database. Do "Connect to a database" in this window, and start the command with DATABASE_URL="\${DB:?}".`);
  }
  return { text, url: new URL(text) };
}
/** Tells two databases apart without naming either. */
const databaseMark = (io: Io) => {
  const { url } = connection(io);
  return createHash("sha256").update(url.hostname.replace("-pooler", "") + url.port + url.pathname).digest("hex").slice(0, 16);
};

async function connected<T>(io: Io, work: (q: Query, client: Client) => Promise<T>): Promise<T> {
  const { text, url } = connection(io);
  const client = new Client({
    connectionString: text,
    ...(url.hostname.endsWith("neon.tech") && !url.searchParams.has("sslmode") ? { ssl: true } : {}),
    connectionTimeoutMillis: 20_000,
    query_timeout: 40_000,
    keepAlive: true,
  });
  // The next query reports a lost connection. Without this, it would end the program.
  client.on("error", () => {});
  try {
    await client.connect();
  } catch (error) {
    throw new Stop(`The database can't be reached${code(error)}. ${NOTHING}`);
  }
  try {
    return await work(async (sql) => (await client.query(sql)).rows, client);
  } finally {
    await Promise.race([client.end().catch(() => {}), new Promise((r) => setTimeout(r, 1000).unref())]);
  }
}

/** One moment of the database, read without locks that anyone could wait for. */
const reading = <T>(io: Io, work: (q: Query) => Promise<T>) =>
  connected(io, async (q) => {
    await q("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await work(q);
    await q("COMMIT");
    return result;
  });

/**
 * The first part of the host and the database, such as ep-cool-name/neondb. The pooled address
 * has the same host with "-pooler". Without a database in the address, pg takes the user's name.
 */
function databaseName(io: Io) {
  const { text, url } = connection(io);
  const { host, database } = new Client({ connectionString: text });
  const name = `${host.split(".")[0].replace(/-pooler$/, "")}/${url.pathname.length > 1 ? database : "(no name)"}`;
  return /^(localhost|127\.0\.0\.1|\[?::1\]?|\/.*)?$/.test(host) ? "on THIS COMPUTER" : `${clean(name)} on the internet`;
}

async function whichDatabase(io: Io, q: Query) {
  const [d] = await q(`SELECT (SELECT string_agg(short_name, ', ' ORDER BY slug) FROM tenants) AS schools,
    (SELECT string_agg(DISTINCT year::text, ', ') FROM cycles WHERE is_active) AS years, (SELECT count(*) FROM "user") AS accounts,
    (SELECT count(*) FROM applications) AS entries, (SELECT to_char(max(created_at), 'YYYY-MM-DD') FROM "user") AS newest`);
  io.print(`Database ${databaseName(io)}: ${clean(d.schools)}. Active year ${clean(d.years) || "none"}. ${d.accounts} accounts, the newest from ${clean(d.newest)}. ${d.entries} entries.\n`);
}

// ---------- Changing ----------

/** The rows a plan names, each with what is in it. */
async function readRows(q: Query, rows: Rows = {}) {
  const found: Partial<Record<Table, Record<string, string>>> = {};
  for (const [table, where] of Object.entries(rows) as [Table, string][]) {
    const all = await q(`SELECT id, md5(t::text) AS content FROM "${table}" t WHERE ${where} ORDER BY id`);
    if (all.length > 0) found[table] = Object.fromEntries(all.map((r) => [r.id, r.content as string]));
  }
  return found;
}
type Found = Awaited<ReturnType<typeof readRows>>;
const counted = (found: Found) =>
  (Object.keys(TABLES) as Table[]).flatMap((t) => (found[t] ? [`  ${Object.keys(found[t]).length} ${TABLES[t]}`] : []));

async function readAll(q: Query, plan: (q: Query) => Promise<Plan>) {
  const made = await plan(q);
  return { ...made, deletes: await readRows(q, made.deleted), changes: await readRows(q, made.changed) };
}

/** Every row of every table that the plan does not name. */
async function everyoneElse(q: Query, now: { deletes: Found; changes: Found }) {
  const sums: string[] = [];
  for (const table of Object.keys(TABLES) as Table[]) {
    const named = Object.keys({ ...now.deletes[table], ...now.changes[table] }).map(lit);
    const [r] = await q(`SELECT count(*) || ' ' || coalesce(md5(string_agg(md5(t::text), '' ORDER BY id)), '') AS sum
      FROM "${table}" t WHERE id <> ALL (ARRAY[${named.join(",")}]::text[])`);
    sums.push(String(r.sum));
  }
  return sums.join("\n");
}

async function change(io: Io, plan: (q: Query) => Promise<Plan>) {
  const before = await reading(io, (q) => readAll(q, plan));
  before.shown.forEach((line) => io.print(line));
  if (before.stop) throw new Stop(`${before.stop} ${NOTHING}`);
  const deletes = counted(before.deletes);
  const changes = counted(before.changes);
  if (deletes.length + changes.length === 0) return io.print(`There is nothing to change. ${NOTHING}`);
  if (deletes.length > 0) io.print(["", "Will be DELETED:", ...deletes].join("\n"));
  if (changes.length > 0) io.print(["", "Will be changed:", ...changes].join("\n"));
  if (before.entries) io.print(`  Decks: ${before.entries.flatMap((e) => e.links).length} attached. They are put on the list and deleted with "decks" afterwards.`);

  const answer = await io.ask(`\nIf all of this is right, ${before.question}: `);
  if (plain(answer) !== plain(before.answer)) return io.print(`That is not the answer. ${NOTHING}`);

  await connected(io, async (q, client) => {
    try {
      await q("BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE");
      // Give up rather than hold up the site, also when this computer goes silent.
      await q("SET LOCAL lock_timeout = '700ms'; SET LOCAL statement_timeout = '20s'; SET LOCAL idle_in_transaction_session_timeout = '10s'");
      // Nobody else can write from here to COMMIT. Reading goes on.
      await q(`LOCK TABLE ${Object.keys(TABLES).map((t) => `"${t}"`).join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
      const now = await readAll(q, plan);
      if (JSON.stringify(now) !== JSON.stringify(before)) {
        throw new Stop(`Something changed since it was shown to you. ${NOTHING} Run the command again and read it anew.`);
      }
      const others = await everyoneElse(q, now);
      if (now.entries?.length) saveDecks(io, now.answer, now.entries);
      for (const step of now.steps) await q(step);
      const ids = (found: Found) => Object.fromEntries(Object.entries(found).map(([t, r]) => [t, `id IN (${Object.keys(r).map(lit).join(",")})`]));
      const left = await readRows(q, ids(now.deletes));
      const kept = await readRows(q, ids(now.changes));
      if (Object.keys(left).length > 0 || counted(kept).join() !== changes.join() || (await everyoneElse(q, now)) !== others) {
        throw new Stop(`The change would not do exactly what was shown. ${NOTHING} Ask the developer.`);
      }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error instanceof Stop) throw error;
      const busy = ["55P03", "40P01"].includes(String((error as { code?: unknown }).code));
      throw new Stop(busy
        ? `Someone was saving at that moment. ${NOTHING} Run the command again.`
        : `The database stopped this or the connection was lost${code(error)}. ${NOTHING} You can run the command again.`);
    }
    try {
      const { command } = await client.query("COMMIT");
      if (command !== "COMMIT") throw new Stop(`The database did not save it. ${NOTHING} You can run the command again.`);
    } catch (error) {
      if (error instanceof Stop) throw error;
      throw new Stop(`RESULT UNKNOWN: the connection was lost while saving${code(error)}. Either all of it was changed or nothing.\nTo find out: ${before.lookUp}`);
    }
  });
  io.print(`Done and saved. ${before.done}`);
}

// ---------- One person ----------

const SCHOOL_YEAR = "c.year || ' ' || t.slug AS year";
const ROUND = "c.phase, CASE WHEN c.results_published THEN 'results are OUT' ELSE 'results not out' END AS results";

/** Everything that belongs to some entries. The entry takes these with it. */
const ofEntries = (which: string): Rows => ({
  applications: `id IN (${which})`,
  application_members: `application_id IN (${which})`,
  deck_uploads: `application_id IN (${which})`,
  screening_assignments: `application_id IN (${which})`,
  screening_scores: `assignment_id IN (SELECT id FROM screening_assignments WHERE application_id IN (${which}))`,
  judge_scores: `application_id IN (${which})`,
  judge_recusals: `application_id IN (${which})`,
  audience_votes: `application_id IN (${which})`,
});

async function person(q: Query, typed: string) {
  const address = plain(typed);
  const who = lit(address);
  const [account] = await q(`SELECT u.id, u.name, u.email_verified, u.phone_number, u.is_super_admin, to_char(u.created_at, 'YYYY-MM-DD') AS since,
    (SELECT count(*)::int FROM "user" WHERE is_super_admin) AS super_admins,
    (SELECT string_agg(t.slug, ', ' ORDER BY t.slug) FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id AND m.role = 'tenant_admin') AS admin_of,
    (SELECT count(*)::int FROM cycle_roles WHERE invited_by = u.id AND user_id IS NULL) AS open_invites
    FROM "user" u WHERE u.email = ${who}`);
  // No id is written like this, so without an account it matches nobody.
  const uid = lit(String(account?.id ?? "no account"));
  const links = `value = ${uid} OR strpos(lower(value), '"email":' || to_json(${who}::text)::text) > 0`;
  const roles = `user_id = ${uid} OR (user_id IS NULL AND lower(invited_email) = ${who})`;
  const entries = `SELECT id FROM applications WHERE lead_user_id = ${uid}`;
  const otherTeams = `NOT is_lead AND lower(email) = ${who} AND application_id NOT IN (${entries})`;
  const own = ofEntries(entries);

  const lines = [`Address: ${clean(address)}`];
  if (account) {
    lines.push(`Account: ${list([account.name, account.email_verified ? "confirmed" : "NOT CONFIRMED", account.phone_number ? `phone ${account.phone_number}` : "no phone number", `since ${account.since}`]).trim()}`);
    if (account.is_super_admin) lines.push(`  SUPER-ADMIN, one of ${account.super_admins}`);
    if (account.admin_of) lines.push(`  ADMIN of ${clean(account.admin_of)}`);
    if (account.open_invites) lines.push(`  ${account.open_invites} invites they sent are still open`);
  } else lines.push("Account: none");
  const add = (title: string, rows: Row[]) => {
    if (rows.length > 0) lines.push(`${title}:`, ...rows.map((r) => list(Object.values(r))));
  };
  const entryRows = await q(`SELECT a.id, ${SCHOOL_YEAR}, a.business_name, a.status, 'phase ' || ${ROUND}, a.award_rank, CASE WHEN a.is_peoples_choice_winner THEN 'People''s Choice' END AS choice,
    (SELECT count(*) FROM application_members m WHERE m.application_id = a.id) || ' in the team' AS team
    FROM applications a JOIN cycles c ON c.id = a.cycle_id JOIN tenants t ON t.id = a.tenant_id WHERE a.lead_user_id = ${uid} ORDER BY c.year, a.id`);
  add("Entries", entryRows);
  add("Roles and invites", await q(`SELECT ${SCHOOL_YEAR}, r.role, CASE WHEN r.is_active THEN '' ELSE 'not active' END AS active,
    CASE WHEN r.user_id = ${uid} THEN 'accepted' WHEN r.user_id IS NULL THEN 'invite still open' ELSE 'accepted by ANOTHER account' END AS state, r.invited_email
    FROM cycle_roles r JOIN cycles c ON c.id = r.cycle_id JOIN tenants t ON t.id = r.tenant_id WHERE r.user_id = ${uid} OR lower(r.invited_email) = ${who} ORDER BY c.year, r.role, r.id`));
  add("Scores they gave", await q(`SELECT ${SCHOOL_YEAR}, s.n || ' in screening' AS screening, j.n || ' in the final' AS final, 'phase ' || ${ROUND} FROM cycles c JOIN tenants t ON t.id = c.tenant_id,
    LATERAL (SELECT count(*) AS n FROM screening_scores s JOIN screening_assignments a ON a.id = s.assignment_id WHERE a.cycle_id = c.id AND a.screener_user_id = ${uid}) s,
    LATERAL (SELECT count(*) AS n FROM judge_scores WHERE cycle_id = c.id AND judge_user_id = ${uid}) j WHERE s.n + j.n > 0 ORDER BY c.year, c.id`));
  add("In other people's teams", await q(`SELECT ${SCHOOL_YEAR}, m.full_name, m.college FROM application_members m JOIN applications a ON a.id = m.application_id
    JOIN cycles c ON c.id = a.cycle_id JOIN tenants t ON t.id = a.tenant_id WHERE m.id IN (SELECT id FROM application_members WHERE ${otherTeams}) ORDER BY c.year, m.id`));

  return {
    address, who, uid, account, lines, entryRows, links, roles, entries, otherTeams, own,
    /** Everything under the account and the address, without the account itself. */
    all: {
      ...own, account: `user_id = ${uid}`, session: `user_id = ${uid}`, verification: links, phone_verifications: `user_id = ${uid}`,
      tenant_memberships: `user_id = ${uid}`, cycle_roles: roles, communication_logs: `lower(recipient) = ${who}`,
    } satisfies Rows,
  };
}

async function look(io: Io, typed: string) {
  await reading(io, async (q) => {
    const p = await person(q, typed);
    p.lines.forEach((line) => io.print(line));
    io.print(["Stored under it:", ...counted(await readRows(q, p.all))].join("\n"));
  });
}

const newAddress = (typed: string, typedNew: string) => async (q: Query): Promise<Plan> => {
  const p = await person(q, typed);
  const address = plain(typedNew);
  const next = lit(address);
  const waiting = await q(`SELECT ${SCHOOL_YEAR}, r.role, lower(r.invited_email) = ${next} AS is_new, s.email AS sender FROM cycle_roles r JOIN cycles c ON c.id = r.cycle_id JOIN tenants t ON t.id = r.tenant_id
    LEFT JOIN "user" s ON s.id = r.invited_by WHERE r.user_id IS NULL AND lower(r.invited_email) IN (${p.who}, ${next}) ORDER BY r.id`);
  const taken = await q(`SELECT id FROM "user" WHERE email = ${next}`);
  const twice = await q(`SELECT mine.id FROM cycle_roles mine JOIN cycle_roles r ON r.cycle_id = mine.cycle_id AND r.role = mine.role AND r.id <> mine.id
    WHERE mine.user_id = ${p.uid} AND lower(mine.invited_email) = ${p.who} AND lower(r.invited_email) = ${next}`);
  const stop = !p.account ? "This address has no account."
    : address === p.address ? "The new address is the old one."
    : taken.length ? "The new address already has an account, and two accounts can't be merged."
    : waiting.some((r) => !r.is_new) ? "An invite to the old address is still open, and whoever reads that address could take it. Remove it on the roster first."
    : twice.length ? "The new address is already invited for the same role and year. Remove that invite on the roster first."
    : undefined;
  return {
    shown: [
      ...p.lines, "", `NEW ADDRESS: ${clean(address)}`,
      ...waiting.filter((r) => r.is_new).map((r) => `When it is confirmed, this account also gets: ${clean(r.role)} ${clean(r.year)}, invited by ${clean(r.sender ?? "nobody known")}`),
    ],
    stop,
    deleted: { account: `user_id = ${p.uid}`, session: `user_id = ${p.uid}`, verification: p.links },
    changed: {
      user: `id = ${p.uid}`,
      cycle_roles: `user_id = ${p.uid} AND lower(invited_email) = ${p.who}`,
      application_members: `lower(email) = ${p.who} AND application_id IN (${p.entries})`,
    },
    // The password goes before the sign-ins, so that nobody can sign in with it in between.
    steps: [
      `UPDATE "user" SET email = ${next}, email_verified = false, updated_at = now() WHERE id = ${p.uid} AND email = ${p.who}`,
      `DELETE FROM account WHERE user_id = ${p.uid}`,
      `DELETE FROM session WHERE user_id = ${p.uid}`,
      `DELETE FROM verification WHERE ${p.links}`,
      `UPDATE cycle_roles SET invited_email = ${next} WHERE user_id = ${p.uid} AND lower(invited_email) = ${p.who}`,
      `UPDATE application_members SET email = ${next} WHERE lower(email) = ${p.who} AND application_id IN (${p.entries})`,
    ],
    question: "type the NEW address",
    answer: address,
    done: 'The account opens again when the person has used "Forgot password?" with the new address.',
    lookUp: 'run "look" with the new address. If it has the account, all of it was changed.',
  };
};

const FORMER = "Former screener or judge";

const deletion = (typed: string, what: string) => async (q: Query): Promise<Plan> => {
  const p = await person(q, typed);
  const entriesOf = async (where: string): Promise<Entry[]> =>
    (await q(`SELECT id, initial_deck_url AS a, final_deck_url AS b FROM applications WHERE lead_user_id = ${p.uid} AND ${where} ORDER BY id`))
      .map((r) => ({ id: String(r.id), links: [r.a, r.b].filter(Boolean).map(String) }));
  const base = {
    shown: p.lines,
    question: "type the person's address",
    answer: p.address,
    done: "",
    lookUp: 'run "look" with the same address. It shows whether the rows are still there.',
  };
  const underAddress = [
    `DELETE FROM communication_logs WHERE lower(recipient) = ${p.who}`,
    `DELETE FROM verification WHERE ${p.links}`,
    `DELETE FROM cycle_roles WHERE ${p.roles}`,
  ];
  const decks = 'Now delete the decks: "decks", then "decks delete".';

  if (what === "teams") {
    return { ...base, deleted: { application_members: p.otherTeams }, steps: [`DELETE FROM application_members WHERE ${p.otherTeams}`] };
  }
  if (what !== "account" && what !== "keep-scores") {
    const one = `SELECT id FROM applications WHERE id = ${lit(what)} AND lead_user_id = ${p.uid}`;
    const entries = await entriesOf(`id = ${lit(what)}`);
    return {
      ...base, shown: [...p.lines, "", `ONLY THE ENTRY ${clean(what)}`], stop: entries.length ? undefined : "This entry is not theirs any more.",
      deleted: ofEntries(one), entries, steps: [`DELETE FROM applications WHERE id IN (${one})`], done: decks,
    };
  }

  const stop = p.account?.is_super_admin && p.account.super_admins === 1 ? "This is the last super-admin. Make someone else one first (pnpm db:admin)." : undefined;
  const entries = await entriesOf("true");
  const gaveScores = `assignment_id IN (SELECT id FROM screening_assignments WHERE screener_user_id = ${p.uid})`;
  if (what === "account") {
    return {
      ...base, stop, entries, done: entries.length ? decks : "",
      deleted: {
        ...p.all,
        user: `id = ${p.uid}`,
        deck_uploads: `${p.own.deck_uploads} OR user_id = ${p.uid}`,
        screening_assignments: `${p.own.screening_assignments} OR screener_user_id = ${p.uid}`,
        screening_scores: `${p.own.screening_scores} OR ${gaveScores}`,
        judge_scores: `${p.own.judge_scores} OR judge_user_id = ${p.uid}`,
        judge_recusals: `${p.own.judge_recusals} OR judge_user_id = ${p.uid}`,
      },
      // The rows of people they invited stay, without the sender.
      changed: { cycle_roles: `invited_by = ${p.uid} AND NOT coalesce(${p.roles}, false)` },
      steps: [...underAddress, `DELETE FROM "user" WHERE id = ${p.uid}`],
    };
  }
  const notOwn = `application_id NOT IN (${p.entries})`;
  return {
    ...base, stop: p.account ? stop : "This address has no account.", entries,
    deleted: p.all,
    changed: {
      user: `id = ${p.uid}`,
      judge_scores: `judge_user_id = ${p.uid} AND ${notOwn}`,
      judge_recusals: `judge_user_id = ${p.uid} AND ${notOwn}`,
      screening_assignments: `screener_user_id = ${p.uid} AND recusal_reason IS NOT NULL AND ${notOwn}`,
    },
    steps: [
      `DELETE FROM account WHERE user_id = ${p.uid}`,
      `DELETE FROM session WHERE user_id = ${p.uid}`,
      ...underAddress,
      `DELETE FROM phone_verifications WHERE user_id = ${p.uid}`,
      `DELETE FROM tenant_memberships WHERE user_id = ${p.uid}`,
      `DELETE FROM applications WHERE lead_user_id = ${p.uid}`,
      `UPDATE judge_scores SET judge_name = '${FORMER}' WHERE judge_user_id = ${p.uid}`,
      `UPDATE judge_recusals SET reason = 'Reason deleted' WHERE judge_user_id = ${p.uid}`,
      `UPDATE screening_assignments SET recusal_reason = 'Reason deleted' WHERE screener_user_id = ${p.uid} AND recusal_reason IS NOT NULL`,
      `UPDATE "user" SET name = '${FORMER}', email = 'removed-' || lower(id) || '@removed.invalid', email_verified = false, image = NULL, phone_number = NULL, phone_number_verified = false,
        phone_verified_at = NULL, city = NULL, default_college = NULL, enrollment_type = NULL, is_super_admin = false, updated_at = now() WHERE id = ${p.uid}`,
    ],
    done: `${entries.length ? `${decks} ` : ""}What is left of the account is under removed-${String(p.account?.id).toLowerCase()}@removed.invalid: note it on your list.`,
  };
};

// ---------- Files on the owner's computer ----------

const fileOf = (io: Io, kind: string, address: string) =>
  path.join(io.folder, `${kind}-${encodeURIComponent(address).replaceAll("'", "%27")}.json`);

function save(io: Io, file: string, text: string) {
  try {
    fs.mkdirSync(io.folder, { recursive: true, mode: 0o700 });
    fs.chmodSync(io.folder, 0o700);
    fs.writeFileSync(`${file}.new`, text, { mode: 0o600 });
    fs.renameSync(`${file}.new`, file);
  } catch (error) {
    throw new Stop(`The file can't be saved in ${io.folder}${code(error)}. ${NOTHING}`);
  }
}

interface DeckList {
  address: string;
  entries: (Entry & { database: string })[];
}

function readDecks(io: Io, address: string): DeckList {
  const file = fileOf(io, "decks", address);
  if (!fs.existsSync(file)) return { address, entries: [] };
  let found: DeckList | null = null;
  try {
    found = JSON.parse(fs.readFileSync(file, "utf8")) as DeckList;
  } catch {
    // Reported below.
  }
  const good = found?.address === address && Array.isArray(found.entries) &&
    found.entries.every((e) => /^[\w-]{8,}$/.test(e.id) && Array.isArray(e.links) && e.links.every((l) => typeof l === "string") && e.database);
  if (!found || !good) throw new Stop(`${file} is not a list of decks for ${clean(address)}. ${NOTHING}`);
  return found;
}

function saveDecks(io: Io, address: string, entries: Entry[]) {
  const database = databaseMark(io);
  const earlier = readDecks(io, address).entries.filter((e) => !entries.some((n) => n.id === e.id));
  const all: DeckList = { address, entries: [...earlier, ...entries.map((e) => ({ ...e, database }))] };
  save(io, fileOf(io, "decks", address), JSON.stringify(all, null, 2));
}

const NO_STORE = "The store can't be read. Check BLOB_READ_WRITE_TOKEN. No file was deleted by this command.";

async function decks(io: Io, remove: boolean) {
  const { list: listFiles, del } = await import("@vercel/blob");
  await listFiles({ limit: 1 }).catch(() => {
    throw new Stop(NO_STORE);
  });
  const typed = await askAddress(io, WHOSE);
  const address = plain(typed);
  /** The entries whose decks this is about, and those of the list the database still has. */
  const read = () => reading(io, async (q) => {
    const p = await person(q, typed);
    const saved = readDecks(io, address).entries;
    const known = await q(`SELECT id, initial_deck_url AS a, final_deck_url AS b, lead_user_id = ${p.uid} AS own FROM applications
      WHERE lead_user_id = ${p.uid} OR id IN (${["", ...saved.map((e) => e.id)].map(lit).join(",")})`);
    const gone = saved.filter((e) => !known.some((k) => k.id === e.id));
    const present = known.filter((k) => k.own).map((k) => ({ id: String(k.id), links: [k.a, k.b].filter(Boolean).map(String) }));
    return { gone, present };
  });
  const { gone, present } = await read();
  if (remove && present.length > 0) io.print(`Left alone, because the database still has them: ${present.map((e) => e.id).join(", ")}`);
  if (remove && gone.length === 0) throw new Stop("No entry of this person has been deleted, or its decks are not on a list here. No file was deleted.");
  if (remove && gone.some((e) => e.database !== databaseMark(io))) {
    throw new Stop("The list was made with another database. No file was deleted.");
  }
  const entries: Entry[] = remove ? gone : [...gone, ...present];
  const inStore = async () => {
    const found: string[] = [];
    let cursor: string | undefined;
    try {
      do {
        const page = await listFiles({ cursor, limit: 1000 });
        found.push(...page.blobs.map((b) => b.pathname).filter((p) => entries.some((e) => p.split("/").pop()!.startsWith(`${e.id}-`))));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    } catch {
      throw new Stop(NO_STORE);
    }
    return found;
  };
  const files = await inStore();
  const links = entries.flatMap((e) => e.links);
  io.print(`Decks of ${clean(address)}, ${entries.length} entries:`);
  // The owner may delete listed files by hand, but never those of an entry that still exists.
  const mark = (file: string) =>
    present.some((e) => e.links.includes(file) || file.split("/").pop()!.startsWith(`${e.id}-`)) ? "STILL IN THE DATABASE" : "";
  const line = (kind: string, file: string) => io.print(list([mark(file), kind, file]));
  for (const f of files) line(links.includes(`/api/uploads/${f}`) ? "attached" : "replaced", f);
  for (const l of links) if (!files.includes(l.replace("/api/uploads/", ""))) line("not in the store", l);
  io.print(`${files.length} files.`);
  if (!remove) return;
  if (files.length === 0) return io.print("No file was deleted. The files are gone already, or this is another store. Keep the list.");
  const answer = await io.ask(`\nThis can't be undone. Only go on if the site uses this database now: ${databaseName(io)}. A copy has the same entries, and this would delete the live site's decks.\nTo delete these files, type the person's address: `);
  if (plain(answer) !== address) return io.print("That is not the answer. No file was deleted.");
  if (JSON.stringify((await read()).gone) !== JSON.stringify(gone)) throw new Stop("Something changed since it was shown to you. No file was deleted. Run the command again.");
  try {
    await del(files);
  } catch {
    throw new Stop("RESULT UNKNOWN: some files may be deleted and some not. Run the command again: it deletes the rest.");
  }
  const left = await inStore();
  io.print(left.length === 0 ? `Done. The list can go now: ${fileOf(io, "decks", address)}` : `${left.length} files are still there. Run the command again.`);
}

async function copy(io: Io, typed: string) {
  const { address, text } = await reading(io, async (q) => {
    const p = await person(q, typed);
    p.lines.forEach((line) => io.print(line));
    const rows = (sql: string) => `(SELECT jsonb_agg(x) FROM (${sql}) x)`;
    const [r] = await q(`SELECT jsonb_pretty(jsonb_build_object(
      'address', ${p.who}::text,
      'account', ${rows(`SELECT name, email, email_verified AS confirmed, phone_number AS phone, default_college AS school, enrollment_type AS enrollment, city, created_at AS created, updated_at AS changed, is_super_admin AS super_admin,
        (SELECT jsonb_agg(t.slug) FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id AND m.role = 'tenant_admin') AS admin_of FROM "user" u WHERE id = ${p.uid}`)},
      'sign_ins', ${rows(`SELECT created_at AS started, updated_at AS renewed, expires_at AS ends, ip_address AS ip, user_agent AS browser FROM session WHERE user_id = ${p.uid} ORDER BY 1`)},
      'applications', ${rows(`SELECT t.slug AS competition, c.year, a.business_name, a.status, a.created_at AS created, a.updated_at AS changed, a.submitted_at AS submitted, a.summary, a.idea_description, a.rationale, a.college, a.enrollment_type AS enrollment,
        a.course_enrolled_confirmed, a.is_existing_business, a.under_revenue_cap_confirmed, a.is_repeat_entrant, a.new_concept_confirmed, a.ip_agreement_confirmed, a.finalist_confirmed AS attendance_confirmed,
        a.initial_deck_filename AS first_deck, a.initial_deck_slide_count AS first_deck_slides, a.final_deck_filename AS final_deck, a.final_deck_slide_count AS final_deck_slides, a.external_deck_url AS slides_link, a.youtube_video_url AS video_link,
        a.pitch_order, a.alternate_order, CASE WHEN c.results_published THEN a.award_rank END AS place, CASE WHEN c.results_published THEN a.is_peoples_choice_winner END AS peoples_choice,
        (SELECT jsonb_agg(m) FROM (SELECT full_name AS name, email, college FROM application_members WHERE application_id = a.id ORDER BY is_lead DESC, full_name) m) AS team,
        (SELECT jsonb_agg(s.applicant_feedback) FROM screening_scores s JOIN screening_assignments n ON n.id = s.assignment_id
          WHERE n.application_id = a.id AND NOT s.is_draft AND s.applicant_feedback <> '' AND c.phase IN ('mentoring', 'final', 'completed')) AS feedback
        FROM applications a JOIN cycles c ON c.id = a.cycle_id JOIN tenants t ON t.id = a.tenant_id WHERE a.lead_user_id = ${p.uid} ORDER BY c.year, a.created_at`)},
      'listed_in_other_teams', ${rows(`SELECT c.year, m.full_name AS name, m.email, m.college FROM application_members m JOIN applications a ON a.id = m.application_id JOIN cycles c ON c.id = a.cycle_id
        WHERE m.id IN (SELECT id FROM application_members WHERE ${p.otherTeams}) ORDER BY 1`)},
      'roles_and_invites', ${rows(`SELECT t.slug AS competition, c.year, r.role, r.display_name AS name, r.title_or_affiliation AS title, r.is_active AS active, r.is_stand_in AS stand_in, r.invited_at AS invited, r.accepted_at AS accepted
        FROM cycle_roles r JOIN cycles c ON c.id = r.cycle_id JOIN tenants t ON t.id = r.tenant_id WHERE ${p.roles} ORDER BY 2, 3`)},
      'scores_given', ${rows(`SELECT c.year, 'screening' AS round, s.scores, s.total_score AS total, s.is_draft AS draft, s.submitted_at AS submitted, NULL::jsonb AS later_change FROM screening_scores s JOIN screening_assignments n ON n.id = s.assignment_id JOIN cycles c ON c.id = n.cycle_id WHERE n.screener_user_id = ${p.uid}
        UNION ALL SELECT c.year, 'final', j.scores, j.total_score, j.is_draft, j.submitted_at, j.draft - 'notes' FROM judge_scores j JOIN cycles c ON c.id = j.cycle_id WHERE j.judge_user_id = ${p.uid} ORDER BY 1, 2, 6`)},
      'stepped_back', ${rows(`SELECT c.year, 'screening' AS round, count(*) AS times FROM screening_assignments n JOIN cycles c ON c.id = n.cycle_id WHERE n.screener_user_id = ${p.uid} AND n.status = 'recused' GROUP BY 1
        UNION ALL SELECT c.year, 'final', count(*) FROM judge_recusals j JOIN cycles c ON c.id = j.cycle_id WHERE j.judge_user_id = ${p.uid} GROUP BY 1 ORDER BY 1, 2`)},
      'emails', ${rows(`SELECT created_at AS time, subject, status, regexp_replace(body, 'https?://\\S+', '[link removed]', 'g') AS text FROM communication_logs WHERE lower(recipient) = ${p.who} ORDER BY 1`)}
      )) AS text`);
    return { address: p.address, text: String(r.text) };
  });
  const file = fileOf(io, "copy", address);
  save(io, file, `${text}\n`);
  io.print(`\nThe copy is in ${file}`);
}

// ---------- Leftovers and recusals ----------

const MARKS = "phone_number_verified OR phone_verified_at IS NOT NULL";
const LEFTOVERS: Record<string, { table: Table; where: string; step: string }> = {
  cities: { table: "user", where: "city IS NOT NULL", step: 'UPDATE "user" SET city = NULL' },
  texts: { table: "communication_logs", where: "channel = 'sms'", step: "DELETE FROM communication_logs" },
  codes: { table: "phone_verifications", where: "true", step: "DELETE FROM phone_verifications" },
  marks: { table: "user", where: MARKS, step: 'UPDATE "user" SET phone_number_verified = false, phone_verified_at = NULL' },
  numbers: { table: "user", where: MARKS, step: 'UPDATE "user" SET phone_number = NULL, phone_number_verified = false, phone_verified_at = NULL' },
};

async function countLeftovers(q: Query) {
  const rows = await q(`SELECT 'cities' AS what, count(*) AS n FROM "user" WHERE city IS NOT NULL
    UNION ALL SELECT 'marks of a confirmed phone', count(*) FROM "user" WHERE ${MARKS}
    UNION ALL SELECT 'phone numbers with the mark (code time)', count(*) FROM "user" WHERE phone_number IS NOT NULL AND phone_number_verified
    UNION ALL SELECT 'phone numbers without it (given since)', count(*) FROM "user" WHERE phone_number IS NOT NULL AND NOT phone_number_verified
    UNION ALL SELECT 'records of codes', count(*) FROM phone_verifications
    UNION ALL SELECT 'text messages in the log', count(*) FROM communication_logs WHERE channel = 'sms'
    UNION ALL SELECT 'of those, handed to Twilio', count(*) FROM communication_logs WHERE channel = 'sms' AND provider = 'twilio'`);
  return rows.map((r) => `${String(r.n).padStart(6)}  ${r.what}`);
}

const clearing = (what: string) => async (q: Query): Promise<Plan> => {
  const { table, where, step } = LEFTOVERS[what];
  const rows = { [table]: where };
  return {
    shown: [...(await countLeftovers(q)), "", `TO CLEAR: ${what}`],
    ...(step.startsWith("DELETE") ? { deleted: rows } : { changed: rows }),
    steps: [`${step} WHERE ${where}`],
    question: `type ${what}`,
    answer: what,
    done: "",
    lookUp: 'run "leftovers". It shows whether they are still there.',
  };
};

/** Recusals of the active years. One from screening also has a note for the final, which is left out. */
const recusals = (q: Query) => q(`SELECT 'judge' AS role, r.id, t.slug, a.business_name, u.name, u.email, r.reason
  FROM judge_recusals r JOIN applications a ON a.id = r.application_id JOIN "user" u ON u.id = r.judge_user_id
  JOIN cycles c ON c.id = r.cycle_id JOIN tenants t ON t.id = r.tenant_id WHERE c.is_active AND r.id NOT LIKE 'jr\\_screening\\_%'
  UNION ALL SELECT 'screener', s.id, t.slug, a.business_name, u.name, u.email, s.recusal_reason
  FROM screening_assignments s JOIN applications a ON a.id = s.application_id JOIN "user" u ON u.id = s.screener_user_id
  JOIN cycles c ON c.id = s.cycle_id JOIN tenants t ON t.id = s.tenant_id WHERE c.is_active AND s.status = 'recused' ORDER BY 3, 4, 6, 1`);
const recusalLine = (r: Row) => list([r.id, r.slug, r.business_name, r.name, r.email, `as a ${r.role}`, r.reason]);

const undoRecusal = (chosen: string) => async (q: Query): Promise<Plan> => {
  const [r] = (await recusals(q)).filter((x) => x.id === chosen);
  if (!r) throw new Stop(`This recusal is gone. ${NOTHING}`);
  const id = lit(String(r.id));
  const note = `id = 'jr_screening_' || ${id}`;
  const screener = r.role === "screener";
  return {
    shown: ["TO UNDO:", recusalLine(r)],
    deleted: { judge_recusals: screener ? note : `id = ${id}` },
    changed: screener ? { screening_assignments: `id = ${id}` } : undefined,
    steps: screener
      ? [`DELETE FROM judge_recusals WHERE ${note}`, `UPDATE screening_assignments SET status = 'assigned', recusal_reason = NULL WHERE id = ${id} AND status = 'recused'`]
      : [`DELETE FROM judge_recusals WHERE id = ${id}`],
    question: "type that person's email address",
    answer: String(r.email),
    done: "They reload the page and enter their scores again.",
    lookUp: 'run "recusals". If the row is gone, it was undone.',
  };
};

// ---------- The command ----------

/** Whether the privacy page says how long records are kept, with nothing open in that part. */
function periodDecided(privacy: string) {
  const parts = privacy.split(/^(?=## )/m).filter((part) => /^## How long we keep it\s*$/m.test(part));
  // The date stands elsewhere on the page.
  return parts.length === 1 && openMarks(parts[0]).every((mark) => mark === "date");
}

/** Gives the exit code. */
export async function owner(args: string[], io: Io): Promise<number> {
  const job = args.join(" ");
  const [kind, what] = args;
  try {
    // The words are not repeated: they can be a stranger's.
    if (!JOBS.includes(job)) {
      throw new Stop(`This is not one of the commands. ${NOTHING} An address doesn't go into the command: the command asks for it. These are the commands:\n${JOBS.map((j) => `pnpm db:owner ${j}`).join("\n")}`);
    }
    if ((kind === "delete" || job === "decks delete") && !periodDecided(io.privacy)) {
      throw new Stop(`The privacy page doesn't say yet how long records are kept: its part "How long we keep it" has an open mark or is missing. Until then nothing is deleted for a person. ${NOTHING}`);
    }
    // Everything that can fail comes before the first question.
    await reading(io, (q) => whichDatabase(io, q));
    if (kind === "look") await look(io, await askAddress(io, WHOSE));
    else if (kind === "copy") await copy(io, await askAddress(io, WHOSE));
    else if (kind === "address") {
      const old = await askAddress(io, WHOSE);
      await change(io, newAddress(old, await askAddress(io, "New address?")));
    } else if (kind === "delete") {
      const who = await askAddress(io, WHOSE);
      const entry = async () => choose(io, (await reading(io, (q) => person(q, who))).entryRows, (r) => list(Object.values(r)), "This person has no entry.");
      await change(io, deletion(who, what === "entry" ? await entry() : what));
    } else if (kind === "decks") await decks(io, what === "delete");
    else if (job === "leftovers") (await reading(io, countLeftovers)).forEach((line) => io.print(line));
    else if (kind === "leftovers") await change(io, clearing(what));
    else {
      const all = await reading(io, recusals);
      if (what === "undo") await change(io, undoRecusal(await choose(io, all, recusalLine, "No recusals in an active year.")));
      else io.print(all.length ? all.map(recusalLine).join("\n") : "No recusals in an active year.");
    }
    return 0;
  } catch (error) {
    // Reading, or before anything was sent. Changes report for themselves.
    io.print(error instanceof Stop ? error.message : `The database stopped this or the connection was lost${code(error)}. ${NOTHING} You can run the command again.`);
    return 1;
  }
}
