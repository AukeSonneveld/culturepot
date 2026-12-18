// Open Library client for books. Docs: https://openlibrary.org/dev/docs/api/search
import type { ExternalItemInput } from "@/server/items";
import {
  type ExternalCategory,
  type ExternalClient,
  ExternalError,
  type FetchFn,
  type SearchResult,
  getJson,
} from "./types";

export const OPEN_LIBRARY = "https://openlibrary.org";
export const OPEN_LIBRARY_COVERS = "https://covers.openlibrary.org/b/id";
/** Open Library asks API clients to identify themselves; no personal contact details here. */
export const OPEN_LIBRARY_USER_AGENT = "TheCulturePot/1.0";
const SEARCH_FIELDS = "key,title,author_name,first_publish_year,cover_i";
export const OPEN_LIBRARY_RESULT_LIMIT = 10;

type OpenLibraryDoc = {
  key: string;
  title: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
};
type OpenLibrarySearchResponse = { numFound: number; docs: OpenLibraryDoc[] };
type OpenLibraryWork = {
  key: string;
  title: string;
  description?: string | { type?: string; value: string };
  covers?: number[];
};

export function openLibraryCoverUrl(coverId: number | null | undefined): string | null {
  return coverId && coverId > 0 ? `${OPEN_LIBRARY_COVERS}/${coverId}-M.jpg` : null;
}

/** "/works/OL45804W" → "OL45804W". */
export function workIdFromKey(key: string): string {
  return key.replace(/^\/works\//, "");
}

/** Work descriptions are either a string or { type, value }. */
export function workDescription(description: OpenLibraryWork["description"]): string | null {
  const text = typeof description === "string" ? description : description?.value;
  return text?.trim() || null;
}

function authors(doc: OpenLibraryDoc | undefined): string | null {
  const names = doc?.author_name?.filter(Boolean) ?? [];
  return names.length ? names.slice(0, 3).join(", ") : null;
}

export function mapOpenLibraryDoc(doc: OpenLibraryDoc): SearchResult {
  return {
    category: "book",
    source: "openlibrary",
    externalId: workIdFromKey(doc.key),
    title: doc.title,
    year: doc.first_publish_year ?? null,
    creator: authors(doc),
    posterUrl: openLibraryCoverUrl(doc.cover_i),
  };
}

const WORK_ID = /^OL\d+W$/;

export function createOpenLibraryClient(options: { fetch?: FetchFn; timeoutMs?: number } = {}): ExternalClient {
  const fetchFn = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const get = <T>(path: string, params?: Record<string, string>) =>
    getJson<T>(fetchFn, "openlibrary", `${OPEN_LIBRARY}${path}${params ? `?${new URLSearchParams(params)}` : ""}`, {
      timeoutMs,
      headers: { "User-Agent": OPEN_LIBRARY_USER_AGENT, Accept: "application/json" },
      cache: "no-store",
    });

  const search = (q: string, limit: number) =>
    get<OpenLibrarySearchResponse>("/search.json", { q, fields: SEARCH_FIELDS, limit: String(limit) });

  return {
    source: "openlibrary",
    async search(category: ExternalCategory, query: string) {
      if (category !== "book") throw new ExternalError("openlibrary", "Open Library has books only.");
      const q = query.trim();
      if (!q) return [];
      const response = await search(q, OPEN_LIBRARY_RESULT_LIMIT);
      return response.docs.filter((d) => d.key?.startsWith("/works/")).map(mapOpenLibraryDoc);
    },

    async getDetails(category: ExternalCategory, externalId: string): Promise<ExternalItemInput> {
      if (category !== "book" || !WORK_ID.test(externalId)) {
        throw new ExternalError("openlibrary", "That doesn't look like an Open Library book.");
      }
      // The work has title and description; the search index has year, authors and cover in one call.
      const [work, indexed] = await Promise.all([
        get<OpenLibraryWork>(`/works/${externalId}.json`),
        search(`key:/works/${externalId}`, 1).catch(() => null),
      ]);
      const doc = indexed?.docs[0];
      return {
        category: "book",
        source: "openlibrary",
        externalId,
        title: work.title || doc?.title || externalId,
        year: doc?.first_publish_year ?? null,
        creator: authors(doc),
        posterUrl: openLibraryCoverUrl(doc?.cover_i ?? work.covers?.find((c) => c > 0)),
        description: workDescription(work.description),
      };
    },
  };
}
