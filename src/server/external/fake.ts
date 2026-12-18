// A fetch that answers TMDB and Open Library requests from the hand-written test
// fixtures, so the add flow works locally without API keys or network. Only
// used outside production (see ./index.ts).
import olSearch from "../../../tests/fixtures/openlibrary/search.json";
import olWorkDune from "../../../tests/fixtures/openlibrary/work-OL893415W.json";
import olWorkMessiah from "../../../tests/fixtures/openlibrary/work-OL893526W.json";
import tmdbMovie438631 from "../../../tests/fixtures/tmdb/movie-438631.json";
import tmdbMovie693134 from "../../../tests/fixtures/tmdb/movie-693134.json";
import tmdbMovie841 from "../../../tests/fixtures/tmdb/movie-841.json";
import tmdbSearchMovie from "../../../tests/fixtures/tmdb/search-movie.json";
import tmdbSearchTv from "../../../tests/fixtures/tmdb/search-tv.json";
import tmdbTv90228 from "../../../tests/fixtures/tmdb/tv-90228.json";
import type { FetchFn } from "./types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Every word of the query appears in the title. */
const matches = (title: string, query: string) => {
  const t = title.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => t.includes(word));
};

const movieDetails: Record<string, unknown> = {
  "693134": tmdbMovie693134,
  "438631": tmdbMovie438631,
  "841": tmdbMovie841,
};
const tvDetails: Record<string, unknown> = { "90228": tmdbTv90228 };
const works: Record<string, { key: string }> = {
  OL893415W: olWorkDune,
  OL893526W: olWorkMessiah,
};

export const fixtureFetch: FetchFn = async (input) => {
  const url = new URL(input);
  const q = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";

  if (url.hostname === "api.themoviedb.org") {
    if (url.pathname === "/3/search/movie") {
      return json({ ...tmdbSearchMovie, results: tmdbSearchMovie.results.filter((r) => matches(r.title, q)) });
    }
    if (url.pathname === "/3/search/tv") {
      return json({ ...tmdbSearchTv, results: tmdbSearchTv.results.filter((r) => matches(r.name, q)) });
    }
    const movie = /^\/3\/movie\/(\d+)$/.exec(url.pathname);
    if (movie) {
      const hit = tmdbSearchMovie.results.find((r) => String(r.id) === movie[1]);
      // Movies without a details fixture get one built from the search result (no director).
      return movieDetails[movie[1]] ? json(movieDetails[movie[1]]) : hit ? json({ ...hit, credits: { cast: [], crew: [] } }) : json({}, 404);
    }
    const tv = /^\/3\/tv\/(\d+)$/.exec(url.pathname);
    if (tv) {
      const hit = tmdbSearchTv.results.find((r) => String(r.id) === tv[1]);
      return tvDetails[tv[1]] ? json(tvDetails[tv[1]]) : hit ? json({ ...hit, created_by: [] }) : json({}, 404);
    }
  }

  if (url.hostname === "openlibrary.org") {
    if (url.pathname === "/search.json") {
      const key = /^key:(\/works\/OL\d+W)$/.exec(q)?.[1];
      const docs = olSearch.docs.filter((d) => (key ? d.key === key : matches(d.title, q)));
      return json({ ...olSearch, q, numFound: docs.length, num_found: docs.length, docs });
    }
    const work = /^\/works\/(OL\d+W)\.json$/.exec(url.pathname);
    if (work) {
      const doc = olSearch.docs.find((d) => d.key === `/works/${work[1]}`);
      return works[work[1]]
        ? json(works[work[1]])
        : doc
          ? json({ key: doc.key, title: doc.title, covers: doc.cover_i ? [doc.cover_i] : [] })
          : json({ error: "notfound", key: `/works/${work[1]}` }, 404);
    }
  }

  return json({ error: "no fixture" }, 404);
};
