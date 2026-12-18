// Vercel's build command (vercel.json): migrate the database when migrationDecision says so, then `next build`.
import { spawnSync } from "node:child_process";
import { migrationDecision } from "./migration-policy";

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const { migrate, reason } = migrationDecision(process.env);
if (migrate) {
  console.log(`Applying migrations: ${reason}`);
  run("npm", ["run", "db:migrate"]);
} else {
  console.log(`Skipping migrations: ${reason}`);
}
run("npm", ["run", "build"]);
