import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { chooseClient, getExternalClient } from "@/server/external";
import { fixtureFetch } from "@/server/external/fake";
import {
  OPEN_LIBRARY_USER_AGENT,
  createOpenLibraryClient,
  workDescription,
} from "@/server/external/openlibrary";
import { createTmdbClient } from "@/server/external/tmdb";
import { ExternalError, type FetchFn, yearFromDate } from "@/server/external/types";
import { validateExternalItem } from "@/server/rules";

const fixture = (path: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8")) as unknown;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fetch stub answering by URL path, recording every call. */
function stubFetch(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fn = vi.fn<FetchFn>(async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init });
    const route = routes[url.pathname];
    return route ? route() : json({ status_message: "not found" }, 404);
  });
  return { fn, calls };
}

describe("TMDB client", () => {
  it("searches movies and maps results with poster, year and director", async () => {
    const { fn, calls } = stubFetch({
      "/3/search/movie": () => json(fixture("tmdb/search-movie.json")),
      "/3/movie/693134": () => json(fixture("tmdb/movie-693134.json")),
      "/3/movie/438631": () => json(fixture("tmdb/movie-438631.json")),
      "/3/movie/841": () => json(fixture("tmdb/movie-841.json")),
    });
    const client = createTmdbClient({ token: "secret-token", fetch: fn });
    const results = await client.search("movie", "  dune ");

    expect(results).toHaveLength(8); // TMDB_RESULT_LIMIT of the fixture's 9
    expect(results[0]).toEqual({
      category: "movie",
      source: "tmdb",
      externalId: "movie:693134",
      title: "Dune: Part Two",
      year: 2024,
      creator: "Denis Villeneuve",
      posterUrl: "https://image.tmdb.org/t/p/w342/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
    });
    expect(results[2]).toMatchObject({ externalId: "movie:841", year: 1984, creator: "David Lynch" });
    // No release date or poster: nulls; details 404 → shown without a director.
    expect(results[3]).toMatchObject({ title: "Dune: The Making Of", year: null, posterUrl: null, creator: null });

    const search = calls[0];
    expect(search.url.toString()).toContain("https://api.themoviedb.org/3/search/movie?");
    expect(search.url.searchParams.get("query")).toBe("dune");
    expect(search.url.searchParams.get("include_adult")).toBe("false");
    expect(new Headers(search.init?.headers).get("Authorization")).toBe("Bearer secret-token");
    const details = calls.find((c) => c.url.pathname === "/3/movie/693134");
    expect(details?.url.searchParams.get("append_to_response")).toBe("credits");
  });

  it("searches series and uses created_by as creator", async () => {
    const { fn } = stubFetch({
      "/3/search/tv": () => json(fixture("tmdb/search-tv.json")),
      "/3/tv/90228": () => json(fixture("tmdb/tv-90228.json")),
    });
    const results = await createTmdbClient({ token: "t", fetch: fn }).search("series", "dune");
    expect(results[0]).toMatchObject({
      category: "series",
      externalId: "tv:90228",
      title: "Dune: Prophecy",
      year: 2024,
      creator: "Diane Ademu-John, Alison Schapker",
    });
    expect(results[1]).toMatchObject({ externalId: "tv:2034", posterUrl: null, creator: null });
  });

  it("gets movie details as an item input that passes validation", async () => {
    const { fn } = stubFetch({ "/3/movie/693134": () => json(fixture("tmdb/movie-693134.json")) });
    const item = await createTmdbClient({ token: "t", fetch: fn }).getDetails("movie", "movie:693134");
    expect(item).toEqual({
      category: "movie",
      source: "tmdb",
      externalId: "movie:693134",
      title: "Dune: Part Two",
      year: 2024,
      // Listed twice in crew (director and screenplay): only once here.
      creator: "Denis Villeneuve",
      posterUrl: "https://image.tmdb.org/t/p/w342/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
      description: "Paul Atreides joins the Fremen and seeks revenge against the conspirators who destroyed his family.",
    });
    expect(() => validateExternalItem(item)).not.toThrow();
  });

  it("gets series details", async () => {
    const { fn } = stubFetch({ "/3/tv/90228": () => json(fixture("tmdb/tv-90228.json")) });
    const item = await createTmdbClient({ token: "t", fetch: fn }).getDetails("series", "tv:90228");
    expect(item).toMatchObject({ category: "series", externalId: "tv:90228", title: "Dune: Prophecy", year: 2024 });
    expect(() => validateExternalItem(item)).not.toThrow();
  });

  it("rejects an external id of the wrong media type without calling TMDB", async () => {
    const { fn } = stubFetch({});
    const client = createTmdbClient({ token: "t", fetch: fn });
    await expect(client.getDetails("series", "movie:693134")).rejects.toBeInstanceOf(ExternalError);
    expect(fn).not.toHaveBeenCalled();
  });

  it("returns no results for an empty query without calling TMDB", async () => {
    const { fn } = stubFetch({});
    expect(await createTmdbClient({ token: "t", fetch: fn }).search("movie", "   ")).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("turns HTTP errors, network failures, timeouts and bad JSON into friendly ExternalErrors", async () => {
    const client = (fetch: FetchFn) => createTmdbClient({ token: "t", fetch, timeoutMs: 20 });

    await expect(client(async () => json({ status_message: "Invalid API key" }, 401)).search("movie", "dune"))
      .rejects.toThrow("TMDB answered with an error (401)");
    await expect(client(async () => { throw new TypeError("fetch failed"); }).search("movie", "dune"))
      .rejects.toThrow("Couldn't reach TMDB");
    await expect(client(async () => new Response("<html>oops</html>", { status: 200 })).search("movie", "dune"))
      .rejects.toThrow("TMDB sent something unexpected");
    await expect(client(async () => json({}, 404)).getDetails("movie", "movie:1"))
      .rejects.toThrow("TMDB doesn't know this one");

    const hanging: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    const error = await client(hanging).search("movie", "dune").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExternalError);
    expect((error as ExternalError).message).toContain("took too long");
  });
});

describe("Open Library client", () => {
  it("searches books with the fields it needs and a descriptive User-Agent", async () => {
    const { fn, calls } = stubFetch({ "/search.json": () => json(fixture("openlibrary/search.json")) });
    const results = await createOpenLibraryClient({ fetch: fn }).search("book", "dune");

    expect(results[0]).toEqual({
      category: "book",
      source: "openlibrary",
      externalId: "OL893415W",
      title: "Dune",
      year: 1965,
      creator: "Frank Herbert",
      posterUrl: "https://covers.openlibrary.org/b/id/11481354-M.jpg",
    });
    expect(results[3]).toMatchObject({
      externalId: "OL5735363W",
      creator: "Brian Herbert, Kevin J. Anderson",
      posterUrl: null,
    });

    const { url, init } = calls[0];
    expect(url.origin + url.pathname).toBe("https://openlibrary.org/search.json");
    expect(url.searchParams.get("q")).toBe("dune");
    expect(url.searchParams.get("fields")).toBe("key,title,author_name,first_publish_year,cover_i");
    expect(url.searchParams.get("limit")).toBe("10");
    const userAgent = new Headers(init?.headers).get("User-Agent");
    expect(userAgent).toBe(OPEN_LIBRARY_USER_AGENT);
    expect(userAgent).not.toMatch(/@/);
  });

  it("gets details from the work (description object) and the search index", async () => {
    const { fn, calls } = stubFetch({
      "/works/OL893415W.json": () => json(fixture("openlibrary/work-OL893415W.json")),
      "/search.json": () => {
        const all = fixture("openlibrary/search.json") as { docs: { key: string }[] };
        return json({ ...all, docs: all.docs.filter((d) => d.key === "/works/OL893415W") });
      },
    });
    const item = await createOpenLibraryClient({ fetch: fn }).getDetails("book", "OL893415W");
    expect(item).toEqual({
      category: "book",
      source: "openlibrary",
      externalId: "OL893415W",
      title: "Dune",
      year: 1965,
      creator: "Frank Herbert",
      posterUrl: "https://covers.openlibrary.org/b/id/11481354-M.jpg",
      description: expect.stringContaining("desert planet Arrakis"),
    });
    expect(() => validateExternalItem(item)).not.toThrow();
    expect(calls.find((c) => c.url.pathname === "/search.json")?.url.searchParams.get("q")).toBe(
      "key:/works/OL893415W",
    );
  });

  it("keeps the work's own data when the search index lookup fails", async () => {
    const { fn } = stubFetch({
      "/works/OL893526W.json": () => json(fixture("openlibrary/work-OL893526W.json")),
      "/search.json": () => json({}, 500),
    });
    const item = await createOpenLibraryClient({ fetch: fn }).getDetails("book", "OL893526W");
    expect(item).toMatchObject({
      title: "Dune Messiah",
      year: null,
      creator: null,
      posterUrl: "https://covers.openlibrary.org/b/id/2421405-M.jpg",
      description: expect.stringContaining("Twelve years after"),
    });
  });

  it("reads both description shapes", () => {
    expect(workDescription("  plain  ")).toBe("plain");
    expect(workDescription({ type: "/type/text", value: "wrapped" })).toBe("wrapped");
    expect(workDescription(undefined)).toBeNull();
    expect(workDescription("   ")).toBeNull();
  });

  it("rejects ids that are not work ids and reports failures kindly", async () => {
    const { fn } = stubFetch({});
    const client = createOpenLibraryClient({ fetch: fn });
    await expect(client.getDetails("book", "OL123M")).rejects.toBeInstanceOf(ExternalError);
    expect(fn).not.toHaveBeenCalled();
    await expect(client.getDetails("book", "OL1W")).rejects.toThrow("Open Library doesn't know this one");
    await expect(
      createOpenLibraryClient({ fetch: async () => json({}, 503) }).search("book", "dune"),
    ).rejects.toThrow("Open Library answered with an error (503)");
  });
});

describe("yearFromDate", () => {
  it("takes the year from TMDB dates", () => {
    expect(yearFromDate("2024-02-27")).toBe(2024);
    expect(yearFromDate("")).toBeNull();
    expect(yearFromDate(undefined)).toBeNull();
  });
});

describe("choosing a client", () => {
  it("fakes only outside production", () => {
    expect(chooseClient("movie", { NODE_ENV: "development" })).toBe("fake");
    expect(chooseClient("movie", { NODE_ENV: "development", TMDB_READ_ACCESS_TOKEN: "x" })).toBe("real");
    expect(chooseClient("series", { NODE_ENV: "production" })).toBe("unconfigured");
    expect(chooseClient("movie", { NODE_ENV: "production", TMDB_READ_ACCESS_TOKEN: "x" })).toBe("real");
    expect(chooseClient("book", { NODE_ENV: "development" })).toBe("real");
    expect(chooseClient("book", { NODE_ENV: "development", EXTERNAL_FAKE: "1" })).toBe("fake");
    expect(chooseClient("book", { NODE_ENV: "production", EXTERNAL_FAKE: "1" })).toBe("real");
  });

  it("refuses movie search in production without a token", () => {
    expect(() => getExternalClient("movie", { NODE_ENV: "production" })).toThrow(ExternalError);
  });

  it("the fixture-backed clients filter by query and resolve details", async () => {
    const tmdb = getExternalClient("movie", { NODE_ENV: "development" });
    const movies = await tmdb.search("movie", "dune");
    expect(movies.map((m) => m.externalId)).toEqual(["movie:693134", "movie:438631", "movie:841", "movie:1046183"]);
    expect(await tmdb.search("movie", "no such film")).toEqual([]);

    const books = getExternalClient("book", { NODE_ENV: "test", EXTERNAL_FAKE: "1" });
    expect((await books.search("book", "hail mary")).map((b) => b.externalId)).toEqual(["OL21745884W"]);
    expect(await books.getDetails("book", "OL21745884W")).toMatchObject({
      title: "Project Hail Mary",
      creator: "Andy Weir",
      year: 2021,
    });
    expect(await fixtureFetch("https://example.com/x").then((r) => r.status)).toBe(404);
  });
});
