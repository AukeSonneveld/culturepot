import { type SQL, and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import {
  type Category,
  type Reaction,
  type RecordStatus,
  communityItems,
  items,
  memberships,
  records,
  users,
} from "@/db/schema";
import { HOT_HALF_LIFE_HOURS, type TopPeriod, periodStart } from "./rules";

export { HOT_HALF_LIFE_HOURS, hotScore, hotWeight, periodStart, type TopPeriod } from "./rules";

/** Best rated only lists items with at least this many ratings. */
export const MIN_BEST_RATINGS = 3;
export const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

export type Sort =
  | { sort: "hot" }
  | { sort: "new" }
  | { sort: "top"; period: TopPeriod }
  | { sort: "best" };

export type RankingQuery = Sort & {
  communityId: string;
  /** Whose own record to include on each row. */
  viewerId: string;
  /** Omit or null for All. */
  category?: Category | null;
  limit?: number;
  offset?: number;
  /** Defaults to the current time; pass one in tests. */
  now?: Date;
};

export type ViewerRecord = { status: RecordStatus; reaction: Reaction | null; rating: number | null };

export type RankedItem = {
  id: string;
  category: Category;
  title: string;
  year: number | null;
  posterUrl: string | null;
  creator: string | null;
  firstSeenAt: Date;
  /** 1–10 scale (half stars); null without ratings. */
  avgRating: number | null;
  ratingCount: number;
  likes: number;
  dislikes: number;
  wantCount: number;
  commentCount: number;
  /** Top: likes − dislikes in the period. Hot: decayed score. Null for New and Best rated. */
  score: number | null;
  viewer: ViewerRecord | null;
};

type RankedRow = {
  id: string;
  category: Category;
  title: string;
  year: number | null;
  poster_url: string | null;
  creator: string | null;
  first_seen_at: string | Date;
  avg_rating: number | string | null;
  rating_count: number;
  likes: number;
  dislikes: number;
  want_count: number;
  comment_count: number;
  period_score: number;
  hot_score: number | string;
  my_status: RecordStatus | null;
  my_reaction: Reaction | null;
  my_rating: number | null;
};

/**
 * One page of a community's items for a sort, counting only active members'
 * records and leaving out items removed from the community.
 */
export async function rankItems(db: Db, query: RankingQuery): Promise<RankedItem[]> {
  const now = query.now ?? new Date();
  const nowParam = sql`${now.toISOString()}::timestamptz`;
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
  const offset = Math.max(Math.trunc(query.offset ?? 0), 0);

  const start = query.sort === "top" ? periodStart(query.period, now) : null;
  const inPeriod = sql`r.reaction is not null and r.reacted_at <= ${nowParam}${
    start ? sql` and r.reacted_at >= ${start.toISOString()}::timestamptz` : sql``
  }`;
  const categoryFilter = query.category ? sql`and i.category = ${query.category}` : sql``;

  let where: SQL = sql`true`;
  let order: SQL;
  switch (query.sort) {
    case "new":
      order = sql`v.first_seen_at desc`;
      break;
    case "top":
      where = sql`coalesce(s.period_reactions, 0) > 0`;
      order = sql`coalesce(s.period_score, 0) desc, v.first_seen_at desc`;
      break;
    case "hot":
      order = sql`coalesce(s.hot_score, 0) desc, v.first_seen_at desc`;
      break;
    case "best":
      where = sql`coalesce(s.rating_count, 0) >= ${MIN_BEST_RATINGS}`;
      order = sql`s.avg_rating desc, s.rating_count desc, v.first_seen_at desc`;
      break;
  }

  // Each reaction's hot weight halves every HOT_HALF_LIFE_HOURS; the exponent is
  // capped so very old reactions don't underflow float8 (0.5^1000 is ~0 anyway).
  const rows = await db.execute<RankedRow>(sql`
    with members as (
      select user_id from memberships
      where community_id = ${query.communityId} and removed_at is null
    ),
    visible as (
      select ci.item_id, ci.first_seen_at
      from community_items ci
      join items i on i.id = ci.item_id
      where ci.community_id = ${query.communityId} and ci.removed_at is null ${categoryFilter}
    ),
    stats as (
      select
        r.item_id,
        avg(r.rating)::float8 as avg_rating,
        count(r.rating)::int as rating_count,
        (count(*) filter (where r.reaction = 'like'))::int as likes,
        (count(*) filter (where r.reaction = 'dislike'))::int as dislikes,
        (count(*) filter (where r.status = 'want'))::int as want_count,
        coalesce(sum(case r.reaction when 'like' then 1 else -1 end) filter (where ${inPeriod}), 0)::int
          as period_score,
        (count(*) filter (where ${inPeriod}))::int as period_reactions,
        coalesce(sum(
          (case r.reaction when 'like' then 1.0 else -1.0 end)::float8
          * power(0.5::float8, least(
              extract(epoch from (${nowParam} - r.reacted_at))::float8 / 3600 / ${HOT_HALF_LIFE_HOURS},
              1000))
        ) filter (where r.reaction is not null and r.reacted_at <= ${nowParam}), 0)::float8 as hot_score
      from records r
      join members m on m.user_id = r.user_id
      join visible v on v.item_id = r.item_id
      group by r.item_id
    ),
    comment_counts as (
      select c.item_id, count(*)::int as comment_count
      from comments c
      join visible v on v.item_id = c.item_id
      where c.community_id = ${query.communityId} and c.deleted_at is null
      group by c.item_id
    )
    select
      i.id, i.category, i.title, i.year, i.poster_url, i.creator, v.first_seen_at,
      s.avg_rating,
      coalesce(s.rating_count, 0) as rating_count,
      coalesce(s.likes, 0) as likes,
      coalesce(s.dislikes, 0) as dislikes,
      coalesce(s.want_count, 0) as want_count,
      coalesce(cc.comment_count, 0) as comment_count,
      coalesce(s.period_score, 0) as period_score,
      coalesce(s.hot_score, 0) as hot_score,
      me.status as my_status, me.reaction as my_reaction, me.rating as my_rating
    from visible v
    join items i on i.id = v.item_id
    left join stats s on s.item_id = v.item_id
    left join comment_counts cc on cc.item_id = v.item_id
    left join records me on me.item_id = v.item_id and me.user_id = ${query.viewerId}
    where ${where}
    order by ${order}, i.id
    limit ${limit} offset ${offset}
  `);

  return rows.map((r) => ({
    id: r.id,
    category: r.category,
    title: r.title,
    year: r.year,
    posterUrl: r.poster_url,
    creator: r.creator,
    firstSeenAt: new Date(r.first_seen_at),
    avgRating: r.avg_rating === null ? null : Number(r.avg_rating),
    ratingCount: r.rating_count,
    likes: r.likes,
    dislikes: r.dislikes,
    wantCount: r.want_count,
    commentCount: r.comment_count,
    score:
      query.sort === "top" ? r.period_score : query.sort === "hot" ? Number(r.hot_score) : null,
    viewer: r.my_status
      ? { status: r.my_status, reaction: r.my_reaction, rating: r.my_rating }
      : null,
  }));
}

export type PersonRef = { id: string; name: string; image: string | null };

export type ItemCommunityStats = {
  avgRating: number | null;
  ratingCount: number;
  likes: number;
  dislikes: number;
  wantCount: number;
  /** Members, most recent first. */
  likedBy: PersonRef[];
  dislikedBy: PersonRef[];
  wants: PersonRef[];
  done: PersonRef[];
  ratedBy: (PersonRef & { rating: number })[];
  viewer: ViewerRecord | null;
};

/** The item page's numbers and who is behind them, counting active members only. */
export async function getItemCommunityStats(
  db: Db,
  input: { itemId: string; communityId: string; viewerId: string },
): Promise<ItemCommunityStats> {
  const rows = await db
    .select({
      person: { id: users.id, name: users.name, image: users.image },
      status: records.status,
      reaction: records.reaction,
      rating: records.rating,
      reactedAt: records.reactedAt,
      ratedAt: records.ratedAt,
      updatedAt: records.updatedAt,
    })
    .from(records)
    .innerJoin(
      memberships,
      and(
        eq(memberships.userId, records.userId),
        eq(memberships.communityId, input.communityId),
        isNull(memberships.removedAt),
      ),
    )
    .innerJoin(users, eq(users.id, records.userId))
    .where(eq(records.itemId, input.itemId))
    .orderBy(desc(records.updatedAt));

  const byTime = (key: "reactedAt" | "ratedAt") => (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    (b[key]?.getTime() ?? 0) - (a[key]?.getTime() ?? 0);

  const liked = rows.filter((r) => r.reaction === "like").sort(byTime("reactedAt"));
  const disliked = rows.filter((r) => r.reaction === "dislike").sort(byTime("reactedAt"));
  const rated = rows.filter((r) => r.rating !== null).sort(byTime("ratedAt"));
  const wants = rows.filter((r) => r.status === "want");
  const ratingSum = rated.reduce((sum, r) => sum + r.rating!, 0);

  const [viewer] = await db
    .select({ status: records.status, reaction: records.reaction, rating: records.rating })
    .from(records)
    .where(and(eq(records.itemId, input.itemId), eq(records.userId, input.viewerId)));

  return {
    avgRating: rated.length ? ratingSum / rated.length : null,
    ratingCount: rated.length,
    likes: liked.length,
    dislikes: disliked.length,
    wantCount: wants.length,
    likedBy: liked.map((r) => r.person),
    dislikedBy: disliked.map((r) => r.person),
    wants: wants.map((r) => r.person),
    done: rows.filter((r) => r.status === "done").map((r) => r.person),
    ratedBy: rated.map((r) => ({ ...r.person, rating: r.rating! })),
    viewer: viewer ?? null,
  };
}

export type ProfileEntry = {
  item: {
    id: string;
    category: Category;
    title: string;
    year: number | null;
    posterUrl: string | null;
    creator: string | null;
  };
  status: RecordStatus;
  reaction: Reaction | null;
  rating: number | null;
  updatedAt: Date;
};

/**
 * A member's done and want lists as seen in a community (items removed from
 * the community are left out), most recently changed first.
 */
export async function getProfileLists(
  db: Db,
  input: { userId: string; communityId: string; category?: Category | null },
): Promise<{ done: ProfileEntry[]; want: ProfileEntry[] }> {
  const rows = await db
    .select({
      item: {
        id: items.id,
        category: items.category,
        title: items.title,
        year: items.year,
        posterUrl: items.posterUrl,
        creator: items.creator,
      },
      status: records.status,
      reaction: records.reaction,
      rating: records.rating,
      updatedAt: records.updatedAt,
    })
    .from(records)
    .innerJoin(items, eq(items.id, records.itemId))
    .innerJoin(
      communityItems,
      and(
        eq(communityItems.itemId, records.itemId),
        eq(communityItems.communityId, input.communityId),
        isNull(communityItems.removedAt),
      ),
    )
    .where(
      and(
        eq(records.userId, input.userId),
        input.category ? eq(items.category, input.category) : undefined,
      ),
    )
    .orderBy(desc(records.updatedAt), desc(records.id));

  return {
    done: rows.filter((r) => r.status === "done"),
    want: rows.filter((r) => r.status === "want"),
  };
}

export type CommunityStats = { memberCount: number; itemCount: number; ratingCount: number };

/** Sidebar numbers: active members, items shown, and their ratings of those items. */
export async function getCommunityStats(db: Db, communityId: string): Promise<CommunityStats> {
  const [row] = await db.execute<{ member_count: number; item_count: number; rating_count: number }>(sql`
    select
      (select count(*)::int from memberships
        where community_id = ${communityId} and removed_at is null) as member_count,
      (select count(*)::int from community_items
        where community_id = ${communityId} and removed_at is null) as item_count,
      (select count(*)::int
        from records r
        join memberships m on m.user_id = r.user_id
          and m.community_id = ${communityId} and m.removed_at is null
        join community_items ci on ci.item_id = r.item_id
          and ci.community_id = ${communityId} and ci.removed_at is null
        where r.rating is not null) as rating_count
  `);
  return { memberCount: row.member_count, itemCount: row.item_count, ratingCount: row.rating_count };
}
