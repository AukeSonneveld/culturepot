// Seeds local demo data: the Breeze community, demo-*@breeze.social users, items,
// records, comments and matching activity. Safe to rerun: it first deletes the
// previous demo data (anything by demo users or on items they created).
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { createDb, type Db } from "../src/db";
import {
  type ActivityType,
  type Category,
  type Reaction,
  type RecordStatus,
  activityLog,
  comments,
  communities,
  communityItems,
  items,
  memberships,
  records,
  users,
} from "../src/db/schema";
import { loadLocalEnv } from "./load-env";

loadLocalEnv();

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DEMO_EMAIL_PATTERN = "demo-%@breeze.social";

function assertLocalDatabase(url: string | undefined): string {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed with NODE_ENV=production");
  if (!url) throw new Error("DATABASE_URL is not set");
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to seed a non-local database (host ${host})`);
  return url;
}

// Deterministic pseudo-random numbers, so every run seeds the same data.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_USERS = [
  { key: "anna", name: "Anna", admin: true },
  { key: "bram", name: "Bram" },
  { key: "chloe", name: "Chloé" },
  { key: "daan", name: "Daan" },
  { key: "eva", name: "Eva" },
  { key: "femke", name: "Femke" },
];

type DemoItem = {
  category: Category;
  title: string;
  year?: number;
  creator?: string;
  externalId?: string;
  city?: string;
  description?: string;
};

const DEMO_ITEMS: DemoItem[] = [
  { category: "movie", externalId: "movie:693134", title: "Dune: Part Two", year: 2024, creator: "Denis Villeneuve" },
  { category: "movie", externalId: "movie:666277", title: "Past Lives", year: 2023, creator: "Celine Song" },
  { category: "movie", externalId: "movie:872585", title: "Oppenheimer", year: 2023, creator: "Christopher Nolan" },
  { category: "movie", externalId: "movie:976893", title: "Perfect Days", year: 2023, creator: "Wim Wenders" },
  { category: "movie", externalId: "movie:915935", title: "Anatomy of a Fall", year: 2023, creator: "Justine Triet" },
  { category: "series", externalId: "tv:136315", title: "The Bear", year: 2022, creator: "Christopher Storer" },
  { category: "series", externalId: "tv:95396", title: "Severance", year: 2022, creator: "Dan Erickson" },
  { category: "series", externalId: "tv:126308", title: "Shōgun", year: 2024, creator: "Rachel Kondo, Justin Marks" },
  { category: "series", externalId: "tv:76331", title: "Succession", year: 2018, creator: "Jesse Armstrong" },
  { category: "book", externalId: "OL27258011W", title: "Tomorrow, and Tomorrow, and Tomorrow", year: 2022, creator: "Gabrielle Zevin" },
  { category: "book", externalId: "OL21745884W", title: "Project Hail Mary", year: 2021, creator: "Andy Weir" },
  { category: "book", externalId: "OL20893680W", title: "Klara and the Sun", year: 2021, creator: "Kazuo Ishiguro" },
  { category: "restaurant", title: "Café Modern", city: "Amsterdam", description: "Set menu in an old bank vault." },
  { category: "restaurant", title: "Ramen Kingdom", city: "Amsterdam" },
  { category: "restaurant", title: "Wilde Zwijnen", city: "Amsterdam", description: "Seasonal Dutch cooking." },
];

const DAY = 24 * 60 * 60 * 1000;

async function deleteDemoData(tx: Db) {
  const demoUsers = tx.select({ id: users.id }).from(users).where(like(users.email, DEMO_EMAIL_PATTERN));
  const demoItems = tx.select({ id: items.id }).from(items).where(inArray(items.createdBy, demoUsers));
  const demoComments = tx.select({ id: comments.id }).from(comments).where(inArray(comments.userId, demoUsers));

  await tx
    .delete(activityLog)
    .where(or(inArray(activityLog.actorId, demoUsers), inArray(activityLog.itemId, demoItems)));
  await tx
    .delete(comments)
    .where(
      or(
        inArray(comments.userId, demoUsers),
        inArray(comments.itemId, demoItems),
        inArray(comments.parentId, demoComments),
      ),
    );
  await tx
    .delete(communityItems)
    .where(or(inArray(communityItems.itemId, demoItems), inArray(communityItems.addedBy, demoUsers)));
  await tx.delete(records).where(or(inArray(records.userId, demoUsers), inArray(records.itemId, demoItems)));
  await tx.delete(items).where(inArray(items.createdBy, demoUsers));
  await tx.delete(memberships).where(inArray(memberships.userId, demoUsers));
  await tx.delete(users).where(like(users.email, DEMO_EMAIL_PATTERN));
}

async function seed(tx: Db) {
  const random = mulberry32(20261218);
  const now = Date.now();
  const yearAgo = now - 365 * DAY;
  const between = (from: number, to: number) => new Date(from + random() * Math.max(to - from, 0));
  const activity: (typeof activityLog.$inferInsert)[] = [];
  const log = (type: ActivityType, actorId: string, createdAt: Date, rest: Partial<typeof activityLog.$inferInsert>) =>
    activity.push({ type, actorId, createdAt, data: {}, ...rest });

  const [community] = await tx
    .insert(communities)
    .values({ slug: "breeze", name: "Breeze", emailDomain: "breeze.social" })
    .onConflictDoUpdate({ target: communities.slug, set: { name: "Breeze", emailDomain: "breeze.social" } })
    .returning();

  const people: (typeof users.$inferSelect)[] = [];
  for (const demo of DEMO_USERS) {
    const joinedAt = new Date(yearAgo - 7 * DAY);
    const [user] = await tx
      .insert(users)
      .values({ email: `demo-${demo.key}@breeze.social`, name: demo.name, createdAt: joinedAt })
      .returning();
    const role = demo.admin ? "admin" : "member";
    await tx.insert(memberships).values({ communityId: community.id, userId: user.id, role, joinedAt });
    log("member_joined", user.id, joinedAt, { communityId: community.id, data: { auto: true, role } });
    people.push(user);
  }

  const seeded: { item: typeof items.$inferSelect; addedAt: Date }[] = [];
  for (const [index, demo] of DEMO_ITEMS.entries()) {
    const creator = people[index % people.length];
    // Spread over the year, with the last few items added this week.
    const addedAt =
      index >= DEMO_ITEMS.length - 3 ? between(now - 6 * DAY, now - DAY) : between(yearAgo, now - 14 * DAY);
    const source = demo.category === "restaurant" ? "manual" : demo.category === "book" ? "openlibrary" : "tmdb";
    const [inserted] = await tx
      .insert(items)
      .values({
        category: demo.category,
        source,
        externalId: demo.externalId ?? null,
        title: demo.title,
        year: demo.year ?? null,
        creator: demo.creator ?? null,
        city: demo.city ?? null,
        description: demo.description ?? null,
        createdBy: creator.id,
        createdAt: addedAt,
        updatedAt: addedAt,
      })
      .onConflictDoNothing({ target: [items.source, items.externalId] })
      .returning();
    const item =
      inserted ??
      (await tx.select().from(items).where(and(eq(items.source, source), eq(items.externalId, demo.externalId!))))[0];
    await tx
      .insert(communityItems)
      .values({ communityId: community.id, itemId: item.id, addedBy: creator.id, firstSeenAt: addedAt })
      .onConflictDoUpdate({
        target: [communityItems.communityId, communityItems.itemId],
        set: { removedAt: null, firstSeenAt: addedAt, addedBy: creator.id },
      });
    log("item_added", creator.id, addedAt, {
      communityId: community.id,
      itemId: item.id,
      data: { created: Boolean(inserted), category: item.category, title: item.title },
    });
    seeded.push({ item, addedAt });
  }

  let recordCount = 0;
  for (const { item, addedAt } of seeded) {
    for (const user of people) {
      const roll = random();
      if (roll < 0.3) continue;
      // Some recent activity so Hot and Top (week) have something to show.
      const at = random() < 0.25 ? between(Math.max(addedAt.getTime(), now - 5 * DAY), now) : between(addedAt.getTime(), now);
      const status: RecordStatus = roll < 0.5 ? "want" : "done";
      let reaction: Reaction | null = null;
      let rating: number | null = null;
      if (status === "done") {
        const r = random();
        reaction = r < 0.55 ? "like" : r < 0.75 ? "dislike" : null;
        if (random() < 0.7) {
          const base = reaction === "dislike" ? 3 : reaction === "like" ? 8 : 6;
          rating = Math.min(10, Math.max(1, base + Math.round((random() - 0.5) * 4)));
        }
      }
      await tx.insert(records).values({
        userId: user.id,
        itemId: item.id,
        status,
        reaction,
        rating,
        reactedAt: reaction ? at : null,
        ratedAt: rating ? at : null,
        createdAt: at,
        updatedAt: at,
      });
      recordCount++;
      const after = { status, reaction, rating };
      log("record_status", user.id, at, { itemId: item.id, data: { before: null, after: { status, reaction: null, rating: null } } });
      if (reaction) log("record_reaction", user.id, at, { itemId: item.id, data: { before: null, after } });
      if (rating) log("record_rating", user.id, at, { itemId: item.id, data: { before: null, after } });
    }
  }

  const thread = async (
    itemIndex: number,
    authorIndex: number,
    body: string,
    replies: [number, string][],
    opts: { deleted?: boolean } = {},
  ) => {
    const { item } = seeded[itemIndex];
    let at = between(now - 30 * DAY, now - 3 * DAY);
    const [top] = await tx
      .insert(comments)
      .values({
        communityId: community.id,
        itemId: item.id,
        userId: people[authorIndex].id,
        body,
        createdAt: at,
        deletedAt: opts.deleted ? new Date(at.getTime() + DAY) : null,
      })
      .returning();
    log("comment_added", people[authorIndex].id, at, {
      communityId: community.id,
      itemId: item.id,
      data: { commentId: top.id, parentId: null },
    });
    if (opts.deleted) {
      log("comment_deleted", people[authorIndex].id, top.deletedAt!, {
        communityId: community.id,
        itemId: item.id,
        data: { commentId: top.id, byAdmin: false },
      });
    }
    for (const [replyAuthor, replyBody] of replies) {
      at = new Date(at.getTime() + random() * DAY);
      const [reply] = await tx
        .insert(comments)
        .values({
          communityId: community.id,
          itemId: item.id,
          userId: people[replyAuthor].id,
          parentId: top.id,
          body: replyBody,
          createdAt: at,
        })
        .returning();
      log("comment_added", people[replyAuthor].id, at, {
        communityId: community.id,
        itemId: item.id,
        data: { commentId: reply.id, parentId: top.id },
      });
    }
  };

  await thread(0, 1, "The sound design alone is worth the cinema ticket.", [
    [2, "Agreed, saw it in IMAX twice."],
    [0, "Book first or film first?"],
  ]);
  await thread(5, 3, "Season 2 episode 6 is the best hour of TV this year.", [[4, "Fishes! So stressful."]]);
  await thread(10, 4, "Spoilers in the replies, careful.", [[1, "Rocky is the best character, no notes."]], {
    deleted: true,
  });
  await thread(12, 0, "Book a week ahead, it fills up fast.", []);

  await tx.insert(activityLog).values(activity);
  return { community, people: people.length, items: seeded.length, records: recordCount, activity: activity.length };
}

const db = createDb(assertLocalDatabase(process.env.DATABASE_URL), { max: 1 });
try {
  const result = await db.transaction(async (tx) => {
    await deleteDemoData(tx);
    return seed(tx);
  });
  const [{ count }] = await db.execute<{ count: number }>(sql`select count(*)::int as count from comments`);
  console.log(
    `Seeded ${result.community.name}: ${result.people} demo users, ${result.items} items, ` +
      `${result.records} records, ${count} comments, ${result.activity} activity rows`,
  );
} finally {
  await db.$client.end();
}
