import os from "os";
import path from "path";
import { createInterface } from "readline";
import { PRIVACY } from "../content/privacy";
import { owner } from "./owner";

/** pnpm db:owner: what the owner does by hand on the database. See RUNBOOK.md. */
function ask(question: string) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string | null>((resolve) => {
    // Ctrl+C or a closed window is no answer.
    lines.once("close", () => resolve(null));
    lines.question(question, (answer) => {
      resolve(answer);
      lines.close();
    });
  });
}

owner(process.argv.slice(2), {
  // Only from the command itself. No file and no default, which could name the wrong database.
  databaseUrl: process.env.DATABASE_URL,
  folder: path.join(os.homedir(), "pitch-requests"),
  privacy: PRIVACY,
  print: (line) => console.log(line),
  ask,
}).then((code) => process.exit(code));
