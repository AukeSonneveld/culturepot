type Env = Record<string, string | undefined>;

/**
 * Whether a build migrates the database. Production always does. A preview only
 * with MIGRATE_PREVIEWS=1, set when Neon gives each preview its own database
 * branch; otherwise it would migrate the production database. Anywhere else
 * (e.g. `npm run vercel-build` locally) migrates.
 */
export function migrationDecision(env: Env): { migrate: boolean; reason: string } {
  if (env.VERCEL_ENV === "production") return { migrate: true, reason: "production deploy" };
  if (env.VERCEL_ENV === "preview") {
    return env.MIGRATE_PREVIEWS === "1"
      ? { migrate: true, reason: "preview deploy with MIGRATE_PREVIEWS=1" }
      : {
          migrate: false,
          reason: "preview deploy without MIGRATE_PREVIEWS=1; this preview uses the database's current schema",
        };
  }
  return { migrate: true, reason: `not a Vercel preview (VERCEL_ENV=${env.VERCEL_ENV ?? "unset"})` };
}

/** Migrations bypass Neon's pooler: DATABASE_URL_UNPOOLED when set, else DATABASE_URL. */
export function migrationDatabaseUrl(env: Env): string | undefined {
  return env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || undefined;
}

/** The host of a database URL, lowercased, with Neon's "-pooler" dropped; null if it doesn't parse. */
function databaseHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace("-pooler.", ".") || null;
  } catch {
    return null;
  }
}

/**
 * A safety net: with PRODUCTION_DATABASE_HOST set, anything but a production deploy
 * (VERCEL_ENV=production) refuses to migrate a database at that host, e.g. a
 * preview that fell back to the production URL. Returns why, or null to go ahead.
 * Neon's pooled and direct hosts count as the same host.
 */
export function productionDatabaseRefusal(env: Env, url: string): string | null {
  const production = env.PRODUCTION_DATABASE_HOST?.trim();
  if (!production || env.VERCEL_ENV === "production") return null;
  const host = databaseHost(url);
  if (host === null || host !== databaseHost(`postgres://${production}`)) return null;
  return `refusing to migrate the production database (${host}) from VERCEL_ENV=${env.VERCEL_ENV ?? "unset"}`;
}
