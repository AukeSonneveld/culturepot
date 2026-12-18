import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export { schema };

export type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** What domain functions take: the app db, a test db, or an open transaction. */
export type Db = Database | Transaction;

/** Creates a client. `prepare: false` keeps Neon's pooled (pgbouncer) endpoint working. */
export function createDb(url: string, options: { max?: number } = {}): Database {
  const client = postgres(url, { prepare: false, max: options.max ?? 10, onnotice: () => {} });
  return drizzle(client, { schema });
}

const globalForDb = globalThis as unknown as { culturepotDb?: Database };

/** The app's shared client, created on first use from DATABASE_URL. */
export function getDb(): Database {
  if (!globalForDb.culturepotDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.culturepotDb = createDb(url);
  }
  return globalForDb.culturepotDb;
}
