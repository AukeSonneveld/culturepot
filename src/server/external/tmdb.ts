// TMDB (themoviedb.org) client for movies and series. Docs: https://developer.themoviedb.org/reference
import type { ExternalItemInput } from "@/server/items";
import { tmdbExternalId } from "@/server/rules";
import {
  type ExternalCategory,
  type ExternalClient,
  ExternalError,
  type FetchFn,
  type SearchResult,
  getJson,
  yearFromDate,
} from "./types";

export const TMDB_API = "https://api.themoviedb.org/3";
export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w342";
/** Results shown per search; each one is enriched with its director / creators. */
export const TMDB_RESULT_LIMIT = 8;

// The parts of TMDB's responses we read.
type TmdbMovieResult = {
  id: number;
  title: string;
  release_date?: string;
  poster_path?: string | null;
  overview?: string;
};
type TmdbTvResult = {
  id: number;
  name: string;
  first_air_date?: string;
  poster_path?: string | null;
  overview?: string;
};
type TmdbSearchResponse<T> = { page: number; results: T[]; total_results: number };
type TmdbMovieDetails = TmdbMovieResult & {
  credits?: { crew?: { job?: string; name: string }[] };
};
type TmdbTvDetails = TmdbTvResult & { created_by?: { name: string }[] };

export function tmdbPosterUrl(posterPath: string | null | undefined): string | null {
  return posterPath ? `${TMDB_POSTER_BASE}${posterPath}` : null;
}

function directorsOf(details: TmdbMovieDetails): string | null {
  const names = (details.credits?.crew ?? []).filter((c) => c.job === "Director").map((c) => c.name);
  return names.length ? [...new Set(names)].join(", ") : null;
}

function creatorsOf(details: TmdbTvDetails): string | null {
  const names = (details.created_by ?? []).map((c) => c.name).filter(Boolean);
  return names.length ? names.join(", ") : null;
}

/** "movie:693134" → 693134 for the category's media type, else throws. */
function parseExternalId(category: ExternalCategory, externalId: string): number {
  const prefix = category === "movie" ? "movie:" : "tv:";
  const match = new RegExp(`^${prefix}(\\d+)$`).exec(externalId);
  if (!match) throw new ExternalError("tmdb", "That doesn't look like a TMDB item.");
  return Number(match[1]);
}

export function mapTmdbMovieDetails(details: TmdbMovieDetails): ExternalItemInput {
  return {
    category: "movie",
    source: "tmdb",
    externalId: tmdbExternalId("movie", details.id),
    title: details.title,
    year: yearFromDate(details.release_date),
    creator: directorsOf(details),
    posterUrl: tmdbPosterUrl(details.poster_path),
    description: details.overview?.trim() || null,
  };
}

export function mapTmdbTvDetails(details: TmdbTvDetails): ExternalItemInput {
  return {
    category: "series",
    source: "tmdb",
    externalId: tmdbExternalId("tv", details.id),
    title: details.name,
    year: yearFromDate(details.first_air_date),
    creator: creatorsOf(details),
    posterUrl: tmdbPosterUrl(details.poster_path),
    description: details.overview?.trim() || null,
  };
}

export function createTmdbClient(options: {
  token: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}): ExternalClient {
  const fetchFn = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const get = <T>(path: string, params: Record<string, string>) => {
    const url = `${TMDB_API}${path}?${new URLSearchParams({ language: "en-US", ...params })}`;
    return getJson<T>(fetchFn, "tmdb", url, {
      timeoutMs,
      headers: { Authorization: `Bearer ${options.token}`, Accept: "application/json" },
      cache: "no-store",
    });
  };

  async function getDetails(category: ExternalCategory, externalId: string): Promise<ExternalItemInput> {
    const id = parseExternalId(category, externalId);
    if (category === "movie") {
      return mapTmdbMovieDetails(
        await get<TmdbMovieDetails>(`/movie/${id}`, { append_to_response: "credits" }),
      );
    }
    return mapTmdbTvDetails(await get<TmdbTvDetails>(`/tv/${id}`, {}));
  }

  return {
    source: "tmdb",
    getDetails,
    async search(category, query) {
      if (category === "book") throw new ExternalError("tmdb", "TMDB has movies and series, not books.");
      const q = query.trim();
      if (!q) return [];
      const params = { query: q, include_adult: "false", page: "1" };
      const results: SearchResult[] =
        category === "movie"
          ? (await get<TmdbSearchResponse<TmdbMovieResult>>("/search/movie", params)).results.map((r) => ({
              category,
              source: "tmdb" as const,
              externalId: tmdbExternalId("movie", r.id),
              title: r.title,
              year: yearFromDate(r.release_date),
              creator: null,
              posterUrl: tmdbPosterUrl(r.poster_path),
            }))
          : (await get<TmdbSearchResponse<TmdbTvResult>>("/search/tv", params)).results.map((r) => ({
              category,
              source: "tmdb" as const,
              externalId: tmdbExternalId("tv", r.id),
              title: r.name,
              year: yearFromDate(r.first_air_date),
              creator: null,
              posterUrl: tmdbPosterUrl(r.poster_path),
            }));

      // Search results carry no director / creators; fetch them, and show the row without one if that fails.
      const shown = results.slice(0, TMDB_RESULT_LIMIT);
      const details = await Promise.allSettled(shown.map((r) => getDetails(category, r.externalId)));
      return shown.map((r, i) => {
        const d = details[i];
        return d.status === "fulfilled" ? { ...r, creator: d.value.creator ?? null } : r;
      });
    },
  };
}
