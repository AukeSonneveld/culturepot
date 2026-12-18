import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, inject } from "vitest";
import { createDb, type Database } from "@/db";
import {
  type Category,
  type Reaction,
  type Role,
  activityLog,
  communities,
  communityItems,
  memberships,
  records,
  users,
} from "@/db/schema";
import { createItem } from "@/server/items";

export const dbAvailable = inject("dbAvailable");

/** describe() for tests that need Postgres; skipped only when global setup allowed it. */
export const describeDb = describe.skipIf(!dbAvailable);

/** A client for the test database, truncated before each test of the calling file. */
export function setupTestDb(): Database {
  const db = createDb(inject("testDatabaseUrl"), { max: 4 });
  beforeEach(async () => {
    if (!dbAvailable) return;
    await db.execute(sql`
      truncate activity_log, comments, community_items, records, items, memberships, communities, users
      restart identity cascade
    `);
  });
  afterAll(async () => {
    await db.$client.end();
  });
  return db;
}

let counter = 0;

export async function makeUser(db: Database, name: string, email?: string) {
  counter += 1;
  const [user] = await db
    .insert(users)
    .values({ name, email: email ?? `${name.toLowerCase()}-${counter}@example.com` })
    .returning();
  return user;
}

export async function makeCommunity(db: Database, slug = "breeze", emailDomain: string | null = null) {
  const [community] = await db.insert(communities).values({ slug, name: slug, emailDomain }).returning();
  return community;
}

export async function addMember(db: Database, communityId: string, userId: string, role: Role = "member") {
  await db.insert(memberships).values({ communityId, userId, role });
}

export async function markRemoved(db: Database, communityId: string, userId: string) {
  await db
    .update(memberships)
    .set({ removedAt: new Date() })
    .where(and(eq(memberships.communityId, communityId), eq(memberships.userId, userId)));
}

export async function makeItem(db: Database, creatorId: string, title: string, category: Category = "movie") {
  counter += 1;
  const { item } =
    category === "restaurant"
      ? await createItem(db, creatorId, { category, title, city: "Amsterdam" })
      : await createItem(db, creatorId, {
          category,
          source: category === "book" ? "openlibrary" : "tmdb",
          externalId:
            category === "book" ? `OL${counter}W` : `${category === "series" ? "tv" : "movie"}:${counter}`,
          title,
        });
  return item;
}

/**
 * Sets a reaction directly, skipping the domain rules: for ranking tests, and for
 * people outside the community (whose records come from another community).
 */
export async function putReaction(db: Database, userId: string, itemId: string, reaction: Reaction, reactedAt: Date) {
  await db
    .insert(records)
    .values({ userId, itemId, status: "done", reaction, reactedAt })
    .onConflictDoUpdate({ target: [records.userId, records.itemId], set: { status: "done", reaction, reactedAt } });
}

/** Backdates a record's reaction / rating timestamps for ranking tests. */
export async function setRecordTimes(
  db: Database,
  userId: string,
  itemId: string,
  times: { reactedAt?: Date; ratedAt?: Date; updatedAt?: Date },
) {
  await db
    .update(records)
    .set(times)
    .where(and(eq(records.userId, userId), eq(records.itemId, itemId)));
}

export async function setFirstSeen(db: Database, communityId: string, itemId: string, firstSeenAt: Date) {
  await db
    .update(communityItems)
    .set({ firstSeenAt })
    .where(and(eq(communityItems.communityId, communityId), eq(communityItems.itemId, itemId)));
}

export async function activityTypes(db: Database) {
  const rows = await db.select({ type: activityLog.type }).from(activityLog).orderBy(activityLog.id);
  return rows.map((r) => r.type);
}

export const hoursAgo = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000);
export const daysAgo = (now: Date, days: number) => hoursAgo(now, days * 24);
