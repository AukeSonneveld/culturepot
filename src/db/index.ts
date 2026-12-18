import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export { schema };

export type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** What domain functions take: the app db, a test db, or an open transaction. */
export type Db = Database | Transaction;

/**
 * Creates a client, sized for serverless functions: each instance keeps a few
 * connections (DB_POOL_MAX, default 3) and drops idle ones after 20 s, so many
 * instances don't exhaust Neon. `prepare: false` keeps Neon's pooled (pgbouncer)
 * endpoint working.
 */
export function createDb(url: string, options: { max?: number } = {}): Database {
  const client = postgres(url, {
    max: options.max ?? (Number(process.env.DB_POOL_MAX) || 3),
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
  });
  return drizzle(client, { schema });
}

const globalForDb = globalThis as unknown as { culturepotDb?: Database };

/** The app's shared client, created once per server instance from DATABASE_URL (Neon's pooled string). */
export function getDb(): Database {
  if (!globalForDb.culturepotDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.culturepotDb = createDb(url);
  }
  return globalForDb.culturepotDb;
}
