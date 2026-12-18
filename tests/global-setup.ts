import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { TestProject } from "vitest/node";
import { createDb } from "../src/db";

const DEFAULT_URL = "postgres://culturepot:culturepot@localhost:5433/culturepot_test";

declare module "vitest" {
  export interface ProvidedContext {
    dbAvailable: boolean;
    testDatabaseUrl: string;
  }
}

/** Creates the test database if missing and migrates it. */
async function prepareDatabase(url: string) {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  // Tests truncate every table: never point them at a database not meant for tests.
  if (!name.includes("test")) {
    throw new Error(`TEST_DATABASE_URL must name a test database (got "${name}")`);
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {}, connect_timeout: 5 });
  try {
    const [exists] = await admin`select 1 from pg_database where datname = ${name}`;
    if (!exists) await admin.unsafe(`create database "${name.replaceAll('"', '""')}"`);
  } finally {
    await admin.end();
  }

  const db = createDb(url, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
  } finally {
    await db.$client.end();
  }
}

export default async function setup(project: TestProject) {
  const url = process.env.TEST_DATABASE_URL || DEFAULT_URL;
  project.provide("testDatabaseUrl", url);
  try {
    await prepareDatabase(url);
    project.provide("dbAvailable", true);
  } catch (error) {
    const err = error as Error & { code?: string };
    const reason = err.message || err.code || String(error);
    if (process.env.ALLOW_SKIP_DB_TESTS === "1") {
      console.warn(
        `\n⚠ Skipping database integration tests (ALLOW_SKIP_DB_TESTS=1): ${reason}\n`,
      );
      project.provide("dbAvailable", false);
      return;
    }
    throw new Error(
      `Integration tests need Postgres (TEST_DATABASE_URL): ${reason}. ` +
        "Start it with `npm run db:up`, or set ALLOW_SKIP_DB_TESTS=1 to skip these tests.",
    );
  }
}
