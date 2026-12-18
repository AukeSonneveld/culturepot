import { fixtureFetch } from "./fake";
import { createOpenLibraryClient } from "./openlibrary";
import { createTmdbClient } from "./tmdb";
import { type ExternalCategory, type ExternalClient, ExternalError } from "./types";

export * from "./types";

type Env = {
  NODE_ENV?: string;
  TMDB_READ_ACCESS_TOKEN?: string;
  EXTERNAL_FAKE?: string;
};

export type ClientChoice = "real" | "fake" | "unconfigured";

/**
 * Which client serves a category. Fixtures stand in only outside production:
 * TMDB when its token is empty, Open Library when EXTERNAL_FAKE=1. Production
 * never fakes; a missing TMDB token there is a configuration error.
 */
export function chooseClient(category: ExternalCategory, env: Env): ClientChoice {
  const production = env.NODE_ENV === "production";
  if (category === "book") return !production && env.EXTERNAL_FAKE === "1" ? "fake" : "real";
  if (env.TMDB_READ_ACCESS_TOKEN) return "real";
  return production ? "unconfigured" : "fake";
}

export function getExternalClient(
  category: ExternalCategory,
  env: Env = {
    NODE_ENV: process.env.NODE_ENV,
    TMDB_READ_ACCESS_TOKEN: process.env.TMDB_READ_ACCESS_TOKEN,
    EXTERNAL_FAKE: process.env.EXTERNAL_FAKE,
  },
): ExternalClient {
  const choice = chooseClient(category, env);
  if (category === "book") {
    return createOpenLibraryClient(choice === "fake" ? { fetch: fixtureFetch } : {});
  }
  if (choice === "unconfigured") {
    throw new ExternalError("tmdb", "Movie and series search isn't set up yet.");
  }
  return createTmdbClient(
    choice === "fake" ? { token: "fixture", fetch: fixtureFetch } : { token: env.TMDB_READ_ACCESS_TOKEN! },
  );
}
