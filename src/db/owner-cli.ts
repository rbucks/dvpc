import os from "os";
import path from "path";
import { PRIVACY } from "../content/privacy";
import { keyboard, owner } from "./owner";

/** pnpm db:owner: what the owner does by hand on the database. See RUNBOOK.md. */
const keys = keyboard(process.stdin, process.stdout, () => {
  console.log("\nStopped. If you had already confirmed a change, look whether it was saved.");
  process.exit(130);
});

owner(process.argv.slice(2), {
  // Only from the command itself. No file and no default, which could name the wrong database.
  databaseUrl: process.env.DATABASE_URL,
  folder: path.join(os.homedir(), "pitch-requests"),
  privacy: PRIVACY,
  print: (line) => console.log(line),
  // Only a person at the keyboard can answer.
  ask: (question) => (process.stdin.isTTY ? keys.ask(question) : Promise.resolve(null)),
}).then(async (code) => {
  await keys.close();
  process.exit(code);
});
