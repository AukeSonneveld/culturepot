import type { Metadata } from "next";
import Link from "next/link";
import { addExternalItemAction, addRestaurantAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import page from "@/components/Page.module.css";
import { Poster } from "@/components/Poster";
import ui from "@/components/ui.module.css";
import { getDb } from "@/db";
import type { Category } from "@/db/schema";
import { CATEGORIES, type CategoryConfig, getCategory } from "@/lib/categories";
import {
  type ExternalCategory,
  type SearchResult,
  getExternalClient,
  isExternalError,
  sourceName,
} from "@/server/external";
import { findItemsByExternalIds, getItemInCommunity } from "@/server/items";
import { type Viewer, getViewer } from "@/server/viewer";
import styles from "./add.module.css";

export const metadata: Metadata = { title: "Add to the pot" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AddPage({ searchParams }: PageProps<"/add">) {
  const viewer = await getViewer();
  const params = await searchParams;
  const categoryId = first(params.category);
  const category = CATEGORIES.find((c) => c.id === categoryId) ?? null;
  const query = (first(params.q) ?? "").trim().slice(0, 200);

  return (
    <>
      <Header viewer={viewer} active={category?.id ?? null} />
      <main className={page.narrow}>
        <h1 className={page.title}>Add to the pot</h1>

        <fieldset className={styles.picker}>
          <legend>What are you adding?</legend>
          <div className={styles.cats}>
            {CATEGORIES.map((c) => (
              <Link
                key={c.id}
                href={`/add?category=${c.id}`}
                className={styles.cat}
                aria-current={c.id === category?.id ? "true" : undefined}
              >
                {c.label}
              </Link>
            ))}
          </div>
        </fieldset>

        {category && category.id !== "restaurant" && (
          <Search viewer={viewer} category={category} query={query} />
        )}
        {category?.id === "restaurant" && <RestaurantForm category={category} />}
      </main>
    </>
  );
}

async function Search({ viewer, category, query }: { viewer: Viewer; category: CategoryConfig; query: string }) {
  const externalCategory = category.id as ExternalCategory;
  const source = category.id === "book" ? "openlibrary" : "tmdb";
  let results: SearchResult[] = [];
  let error: string | null = null;
  const inPot = new Map<string, string>();

  if (query) {
    try {
      results = await getExternalClient(externalCategory).search(externalCategory, query);
    } catch (e) {
      if (!isExternalError(e)) throw e;
      error = e.message;
    }
    // Items already in the catalog; those shown in this community link to their page.
    const db = getDb();
    const existing = await findItemsByExternalIds(db, source, results.map((r) => r.externalId));
    for (const item of existing) {
      if (await getItemInCommunity(db, item.id, viewer.community.id)) inPot.set(item.externalId!, item.id);
    }
  }

  const label = `Search ${category.label.toLowerCase()}`;
  return (
    <div className={styles.search}>
      <form action="/add" method="get" role="search" className={styles.searchForm}>
        <input type="hidden" name="category" value={category.id} />
        <label htmlFor="q" className={styles.searchLabel}>
          {label}
        </label>
        <div className={styles.searchBox}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#29061B" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input id="q" name="q" type="search" defaultValue={query} placeholder={category.id === "book" ? "Title or author" : "Title"} autoFocus required />
          <button type="submit" className={ui.btnDark}>
            Search
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className={styles.searchError}>
          {error}
        </p>
      )}
      {query && !error && results.length === 0 && (
        <p className={styles.noResults}>Nothing found for “{query}”. Try another spelling or fewer words.</p>
      )}
      {results.length > 0 && (
        <ul className={styles.results} aria-label="Results">
          {results.map((r) => (
            <ResultRow key={r.externalId} result={r} existingId={inPot.get(r.externalId)} category={category.id} />
          ))}
        </ul>
      )}
      <p className={styles.source}>Results from {sourceName(source)}.</p>
    </div>
  );
}

function ResultRow({ result, existingId, category }: { result: SearchResult; existingId?: string; category: Category }) {
  const config = getCategory(category);
  return (
    <li className={styles.result}>
      <Poster title={result.title} src={result.posterUrl} variant="result" />
      <div className={styles.resultText}>
        <span className={styles.resultTitle}>
          {result.title} {result.year && <span className={styles.year}>{result.year}</span>}
        </span>
        {result.creator && <span className={styles.creator}>{result.creator}</span>}
      </div>
      {existingId ? (
        <Link href={`/items/${existingId}`} className={styles.exists}>
          Already in the pot →
        </Link>
      ) : (
        <ActionForm action={addExternalItemAction} className={styles.addForm} aria-label={`Add ${result.title}`}>
          <input type="hidden" name="category" value={category} />
          <input type="hidden" name="externalId" value={result.externalId} />
          <button type="submit" className={`${ui.btnPrimary} ${ui.small}`}>
            Add
          </button>
          <button type="submit" name="status" value="want" className={ui.btnOutline}>
            Add · {config.wantLabel}
          </button>
          <button type="submit" name="status" value="done" className={ui.btnOutline}>
            Add · {config.doneLabel}
          </button>
        </ActionForm>
      )}
    </li>
  );
}

function RestaurantForm({ category }: { category: CategoryConfig }) {
  return (
    <ActionForm action={addRestaurantAction} className={styles.restaurant}>
      <label className={ui.field}>
        Name
        <input className={ui.input} name="title" placeholder="e.g. Café de Klos" required maxLength={200} />
      </label>
      <label className={ui.field}>
        City
        <input className={ui.input} name="city" placeholder="Amsterdam" maxLength={100} />
      </label>
      <label className={ui.field}>
        Google Maps link (optional)
        <input className={ui.input} name="mapsUrl" type="url" placeholder="https://maps.app.goo.gl/…" pattern="https?://.+" />
      </label>
      <div className={styles.restaurantButtons}>
        <button type="submit" className={ui.btnPrimary}>
          Add restaurant
        </button>
        <button type="submit" name="status" value="want" className={ui.btnOutline}>
          Add · {category.wantLabel}
        </button>
        <button type="submit" name="status" value="done" className={ui.btnOutline}>
          Add · {category.doneLabel}
        </button>
      </div>
    </ActionForm>
  );
}
