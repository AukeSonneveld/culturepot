type Env = { VERCEL_ENV?: string; MIGRATE_PREVIEWS?: string };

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
export function migrationDatabaseUrl(env: {
  DATABASE_URL?: string;
  DATABASE_URL_UNPOOLED?: string;
}): string | undefined {
  return env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || undefined;
}
