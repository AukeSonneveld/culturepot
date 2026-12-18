import Link from "next/link";
import { quickWant } from "@/app/actions";
import { getDb } from "@/db";
import type { Category } from "@/db/schema";
import { type CategoryConfig, getCategory } from "@/lib/categories";
import { formatAverage, pluralize, recordLabel } from "@/lib/format";
import { DEFAULT_TOP_PERIOD, HOME_PAGE_SIZE, TOP_PERIODS, parsePage, parseSort, sortHref, topPeriodLabel } from "@/lib/sort";
import { type RankedItem, type Sort, getCommunityStats, getProfileLists, rankItems } from "@/server/ranking";
import { type Viewer } from "@/server/viewer";
import { ActionForm } from "./ActionForm";
import { Header } from "./Header";
import styles from "./Home.module.css";
import { Poster } from "./Poster";
import ui from "./ui.module.css";

type SearchParams = Record<string, string | string[] | undefined>;

const WATCHLIST_PREVIEW = 3;

export async function HomeView({
  viewer,
  category,
  searchParams,
}: {
  viewer: Viewer;
  category: CategoryConfig | null;
  searchParams: SearchParams;
}) {
  const db = getDb();
  const sort = parseSort(searchParams);
  const page = parsePage(searchParams);
  const offset = (page - 1) * HOME_PAGE_SIZE;
  const basePath = category ? `/${category.slug}` : "/";
  const [rows, stats, lists] = await Promise.all([
    // One extra row tells whether there is a next page.
    rankItems(db, {
      ...sort,
      communityId: viewer.community.id,
      viewerId: viewer.user.id,
      category: category?.id,
      limit: HOME_PAGE_SIZE + 1,
      offset,
    }),
    getCommunityStats(db, viewer.community.id),
    getProfileLists(db, { userId: viewer.user.id, communityId: viewer.community.id, category: category?.id }),
  ]);
  const items = rows.slice(0, HOME_PAGE_SIZE);
  const hasMore = rows.length > HOME_PAGE_SIZE;
  const addHref = category ? `/add?category=${category.id}` : "/add";
  const addLabel = category ? category.singular : "Add something";
  const title = category ? category.label : "Everything";

  return (
    <>
      <Header viewer={viewer} active={category?.id ?? "all"} />
      <main className={styles.main}>
        <section className={styles.content} aria-labelledby="home-title">
          <div className={styles.titleRow}>
            <div>
              <p className={styles.kicker}>
                {viewer.community.name} · {pluralize(stats.memberCount, "member")}
              </p>
              <h1 id="home-title" className={`${ui.pageTitle} ${styles.title}`}>
                {title}
              </h1>
            </div>
            <Link href={addHref} className={`${ui.btnPrimary} ${styles.addButton}`}>
              <PlusIcon size={16} />
              {addLabel}
            </Link>
          </div>

          <SortTabs basePath={basePath} sort={sort} />

          {items.length > 0 ? (
            <>
              <ol className={styles.list} start={offset + 1}>
                {items.map((item, index) => (
                  <Row key={item.id} item={item} rank={offset + index + 1} showCategory={!category} />
                ))}
              </ol>
              {hasMore && (
                <Link href={sortHref(basePath, sort, page + 1)} className={`${ui.btnOutline} ${styles.more}`}>
                  More
                </Link>
              )}
            </>
          ) : page > 1 ? (
            <div className={`${ui.card} ${styles.empty}`}>
              <p>Nothing more here.</p>
              <Link href={sortHref(basePath, sort)} className={ui.btnOutline}>
                Back to the top
              </Link>
            </div>
          ) : (
            <EmptyState sort={sort} category={category} addHref={addHref} addLabel={addLabel} />
          )}
        </section>

        <aside className={styles.aside}>
          <div className={styles.communityCard}>
            <h2>{viewer.community.name}</h2>
            <p>What your colleagues actually watched, read and ate. Not some random list from the internet.</p>
            <p className={styles.communityStats}>
              {pluralize(stats.memberCount, "member")} · {pluralize(stats.itemCount, "item")} ·{" "}
              {pluralize(stats.ratingCount, "rating")}
            </p>
          </div>
          <Watchlist viewer={viewer} want={lists.want} category={category} />
        </aside>
      </main>
      <Link href={addHref} className={styles.fab} aria-label={addLabel}>
        <PlusIcon size={24} />
      </Link>
    </>
  );
}

function SortTabs({ basePath, sort }: { basePath: string; sort: Sort }) {
  const tab = (label: string, target: Sort) => (
    <Link href={sortHref(basePath, target)} className={styles.tab} aria-current={sort.sort === target.sort ? "page" : undefined}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Sort" className={styles.tabs}>
      {tab("Hot", { sort: "hot" })}
      {tab("New", { sort: "new" })}
      <details key={sortHref(basePath, sort)} className={`${ui.disclosure} ${styles.topMenu}`}>
        <summary className={styles.tab} aria-current={sort.sort === "top" ? "page" : undefined}>
          Top: {topPeriodLabel(sort.sort === "top" ? sort.period : DEFAULT_TOP_PERIOD)} ▾
        </summary>
        <ul className={styles.menu}>
          {TOP_PERIODS.map((p) => (
            <li key={p.id}>
              <Link
                href={sortHref(basePath, { sort: "top", period: p.id })}
                aria-current={sort.sort === "top" && sort.period === p.id ? "page" : undefined}
              >
                Top {p.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>
      {tab("Best rated", { sort: "best" })}
    </nav>
  );
}

function Row({ item, rank, showCategory }: { item: RankedItem; rank: number; showCategory: boolean }) {
  const category = getCategory(item.category);
  const href = `/items/${item.id}`;
  const avg = formatAverage(item.avgRating);
  return (
    <li className={styles.row}>
      <span className={styles.rank}>{rank}</span>
      <Link href={href} className={styles.posterLink} aria-hidden="true" tabIndex={-1}>
        <Poster title={item.title} src={item.posterUrl} variant="row" />
      </Link>
      <div className={styles.body}>
        <Link href={href} className={styles.itemTitle}>
          {item.title} {item.year && <span className={styles.year}>{item.year}</span>}
        </Link>
        <div className={styles.meta}>
          {showCategory && <span className={styles.categoryLabel}>{category.noun}</span>}
          <span>
            {avg ? (
              <>
                <b>★ {avg}</b> · {pluralize(item.ratingCount, "rating")}
              </>
            ) : (
              "No ratings yet"
            )}
          </span>
          <span className={styles.icon} title="Likes">
            <ThumbIcon up />
            <span className={ui.srOnly}>Likes: </span>
            {item.likes}
          </span>
          <span className={styles.icon} title="Dislikes">
            <ThumbIcon />
            <span className={ui.srOnly}>Dislikes: </span>
            {item.dislikes}
          </span>
          <span>
            {item.wantCount} {category.wantLabel.toLowerCase()}
          </span>
          <span>{pluralize(item.commentCount, "comment")}</span>
        </div>
        <div className={styles.metaCompact}>
          {showCategory && <span className={styles.categoryLabel}>{category.noun}</span>}
          {avg && <b>★ {avg}</b>}
          {avg && " · "}
          {pluralize(item.likes, "like")} · {item.wantCount} want
        </div>
      </div>
      <div className={styles.mine}>
        {item.viewer ? (
          <span className={styles.chip}>{recordLabel(item.category, item.viewer)}</span>
        ) : (
          <ActionForm action={quickWant} className={styles.quickWantForm}>
            <input type="hidden" name="itemId" value={item.id} />
            <button type="submit" className={`${ui.btnOutline} ${styles.quickWant}`}>
              + {category.wantLabel}
              <span className={ui.srOnly}>: {item.title}</span>
            </button>
          </ActionForm>
        )}
      </div>
    </li>
  );
}

function EmptyState({
  sort,
  category,
  addHref,
  addLabel,
}: {
  sort: Sort;
  category: CategoryConfig | null;
  addHref: string;
  addLabel: string;
}) {
  const what = category ? category.label.toLowerCase() : "items";
  const when = sort.sort === "top" && sort.period !== "all" ? `in the ${topPeriodLabel(sort.period)}` : "yet";
  const message =
    sort.sort === "best"
      ? `No ${what} with 3 or more ratings yet.`
      : sort.sort === "top"
        ? `No likes or dislikes on ${what} ${when}.`
        : `Nothing here yet. Be the first to add one.`;
  return (
    <div className={`${ui.card} ${styles.empty}`}>
      <p>{message}</p>
      <Link href={addHref} className={ui.btnPrimary}>
        <PlusIcon size={16} />
        {addLabel}
      </Link>
    </div>
  );
}

function Watchlist({
  viewer,
  want,
  category,
}: {
  viewer: Viewer;
  want: { item: { id: string; title: string; posterUrl: string | null; category: Category } }[];
  category: CategoryConfig | null;
}) {
  const seeAll = `/people/${viewer.user.id}?tab=want${category ? `&category=${category.id}` : ""}`;
  return (
    <div className={`${ui.card} ${styles.watchlist}`}>
      <div className={styles.watchlistHead}>
        <h2>Your watchlist</h2>
        {want.length > 0 && <Link href={seeAll}>See all {want.length}</Link>}
      </div>
      {want.length > 0 ? (
        <ul>
          {want.slice(0, WATCHLIST_PREVIEW).map(({ item }) => (
            <li key={item.id}>
              <Poster title={item.title} src={item.posterUrl} variant="mini" />
              <Link href={`/items/${item.id}`}>{item.title}</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.watchlistEmpty}>
          Nothing on your list yet. Use “+ {category ? category.wantLabel : "Want to …"}” on anything that looks good.
        </p>
      )}
    </div>
  );
}

function PlusIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size > 20 ? 2.6 : 2.5} strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function ThumbIcon({ up = false }: { up?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path
        d={
          up
            ? "M7 10v11H4V10zM7 10l4-7a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2l-2 7a2 2 0 0 1-2 2H7"
            : "M7 14V3H4v11zM7 14l4 7a2 2 0 0 0 3-2l-1-5h6a2 2 0 0 0 2-2l-2-7a2 2 0 0 0-2-2H7"
        }
      />
    </svg>
  );
}
