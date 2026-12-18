import type { ExternalItemInput } from "@/server/items";

export type ExternalCategory = ExternalItemInput["category"];
export type ExternalSource = ExternalItemInput["source"];

/** One search hit, enough to show a result row and to add the item. */
export type SearchResult = {
  category: ExternalCategory;
  source: ExternalSource;
  /** As stored on items: "movie:693134", "tv:1396", "OL45804W". */
  externalId: string;
  title: string;
  year: number | null;
  creator: string | null;
  posterUrl: string | null;
};

export interface ExternalClient {
  readonly source: ExternalSource;
  search(category: ExternalCategory, query: string): Promise<SearchResult[]>;
  getDetails(category: ExternalCategory, externalId: string): Promise<ExternalItemInput>;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** A failed external call; `message` is safe to show to users. */
export class ExternalError extends Error {
  constructor(
    readonly source: ExternalSource,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ExternalError";
  }
}

export function isExternalError(error: unknown): error is ExternalError {
  return error instanceof ExternalError;
}

const SOURCE_NAMES: Record<ExternalSource, string> = { tmdb: "TMDB", openlibrary: "Open Library" };

export function sourceName(source: ExternalSource): string {
  return SOURCE_NAMES[source];
}

/** "2024-02-27" → 2024; empty or malformed → null. */
export function yearFromDate(date: string | null | undefined): number | null {
  const match = /^(\d{4})/.exec(date ?? "");
  return match ? Number(match[1]) : null;
}

/** GETs JSON with a timeout; any failure becomes an ExternalError with a friendly message. */
export async function getJson<T>(
  fetchFn: FetchFn,
  source: ExternalSource,
  url: string,
  init: RequestInit & { timeoutMs: number },
): Promise<T> {
  const { timeoutMs, ...rest } = init;
  const name = sourceName(source);
  let response: Response;
  try {
    response = await fetchFn(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) {
    const timedOut = cause instanceof Error && cause.name === "TimeoutError";
    throw new ExternalError(
      source,
      timedOut ? `${name} took too long to answer. Try again in a moment.` : `Couldn't reach ${name}. Try again in a moment.`,
      { cause },
    );
  }
  if (response.status === 404) throw new ExternalError(source, `${name} doesn't know this one.`);
  if (!response.ok) {
    throw new ExternalError(source, `${name} answered with an error (${response.status}). Try again in a moment.`);
  }
  try {
    return (await response.json()) as T;
  } catch (cause) {
    throw new ExternalError(source, `${name} sent something unexpected. Try again in a moment.`, { cause });
  }
}
