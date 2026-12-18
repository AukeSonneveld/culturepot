// Applies drizzle/ migrations to DATABASE_URL. Runs in Vercel's build: `npm run db:migrate && next build`.
import { loadLocalEnv } from "./load-env";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "../src/db";

loadLocalEnv();

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const db = createDb(url, { max: 1 });
await migrate(db, { migrationsFolder: "drizzle" });
await db.$client.end();
console.log("Migrations applied");
