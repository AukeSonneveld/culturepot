// Applies drizzle/ migrations: `npm run db:migrate`, and on deploy from scripts/vercel-build.ts.
// Uses DATABASE_URL_UNPOOLED (Neon's direct connection) when set, else DATABASE_URL.
import { loadLocalEnv } from "./load-env";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "../src/db";
import { migrationDatabaseUrl } from "./migration-policy";

loadLocalEnv();

const url = migrationDatabaseUrl(process.env);
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const db = createDb(url, { max: 1 });
await migrate(db, { migrationsFolder: "drizzle" });
await db.$client.end();
console.log("Migrations applied");
