import { and, asc, desc, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { type Category, type Item, type Source, comments, communityItems, items, memberships } from "@/db/schema";
import { logActivity } from "./activity";
import { NotFoundError } from "./errors";
import { requireAdmin, requireMember } from "./memberships";
import {
  assertCanEditRestaurant,
  normalizeRestaurantInput,
  validateExternalItem,
} from "./rules";

export type ExternalItemInput = {
  category: "movie" | "series" | "book";
  source: "tmdb" | "openlibrary";
  /** TMDB: "movie:693134" / "tv:1396" (see tmdbExternalId). Open Library: work key, e.g. "OL45804W". */
  externalId: string;
  title: string;
  year?: number | null;
  creator?: string | null;
  posterUrl?: string | null;
  description?: string | null;
};

export type RestaurantItemInput = {
  category: "restaurant";
  title: string;
  city?: string | null;
  mapsUrl?: string | null;
  description?: string | null;
};

export type CreateItemInput = ExternalItemInput | RestaurantItemInput;

/**
 * Makes sure the item shows in every community the user is an active member of:
 * inserts missing community_items rows and brings back removed ones (with a new
 * first_seen_at). Returns the communities where the item (re)appeared.
 */
export async function ensureCommunityItems(db: Db, userId: string, itemId: string): Promise<string[]> {
  const rows = await db.execute<{ community_id: string }>(sql`
    insert into ${communityItems} (community_id, item_id, added_by)
    select ${memberships.communityId}, ${itemId}, ${userId}
    from ${memberships}
    where ${memberships.userId} = ${userId} and ${memberships.removedAt} is null
    on conflict (community_id, item_id) do update
      set removed_at = null, first_seen_at = now(), added_by = excluded.added_by
      where ${communityItems.removedAt} is not null
    returning community_id
  `);
  return rows.map((r) => r.community_id);
}

/**
 * Adds an item to the shared catalog and to the actor's communities. If an item
 * with the same source and external id exists, returns that one instead
 * (created: false) and still makes sure it shows in the actor's communities.
 */
export async function createItem(
  db: Db,
  actorId: string,
  input: CreateItemInput,
): Promise<{ item: Item; created: boolean }> {
  return db.transaction(async (tx) => {
    const result = await upsertCatalogItem(tx, actorId, input);
    await showAddedItem(tx, actorId, result);
    return result;
  });
}

/** createItem's first half: the catalog row only (touches no community_items). */
export async function upsertCatalogItem(
  db: Db,
  actorId: string,
  input: CreateItemInput,
): Promise<{ item: Item; created: boolean }> {
  const values =
    input.category === "restaurant"
      ? {
          category: input.category,
          source: "manual" as const,
          externalId: null,
          ...normalizeRestaurantInput(input),
          createdBy: actorId,
        }
      : (validateExternalItem(input),
        {
          category: input.category,
          source: input.source,
          externalId: input.externalId,
          title: input.title.trim(),
          year: input.year ?? null,
          creator: input.creator ?? null,
          posterUrl: input.posterUrl ?? null,
          description: input.description ?? null,
          createdBy: actorId,
        });

  const [inserted] = await db
    .insert(items)
    .values(values)
    .onConflictDoNothing({ target: [items.source, items.externalId] })
    .returning();
  const item =
    inserted ??
    (
      await db
        .select()
        .from(items)
        .where(and(eq(items.source, values.source), eq(items.externalId, values.externalId!)))
    )[0];
  return { item, created: Boolean(inserted) };
}

/** createItem's second half: shows the item in the actor's communities and logs it as added. */
export async function showAddedItem(
  db: Db,
  actorId: string,
  { item, created }: { item: Item; created: boolean },
): Promise<void> {
  const appearedIn = await ensureCommunityItems(db, actorId, item.id);
  const data = { created, category: item.category, title: item.title };
  if (appearedIn.length > 0) {
    await logActivity(
      db,
      appearedIn.map((communityId) => ({
        actorId,
        type: "item_added" as const,
        communityId,
        itemId: item.id,
        data,
      })),
    );
  } else if (created) {
    await logActivity(db, { actorId, type: "item_added", itemId: item.id, data });
  }
}

export async function getItem(db: Db, itemId: string): Promise<Item | null> {
  const [item] = await db.select().from(items).where(eq(items.id, itemId));
  return item ?? null;
}

/**
 * The item if it is shown in the community (present and not removed), else null,
 * with when and by whom it (re)appeared there.
 */
export async function getItemInCommunity(
  db: Db,
  itemId: string,
  communityId: string,
): Promise<(Item & { firstSeenAt: Date; addedBy: string }) | null> {
  const [row] = await db
    .select({ item: items, firstSeenAt: communityItems.firstSeenAt, addedBy: communityItems.addedBy })
    .from(communityItems)
    .innerJoin(items, eq(items.id, communityItems.itemId))
    .where(
      and(
        eq(communityItems.itemId, itemId),
        eq(communityItems.communityId, communityId),
        isNull(communityItems.removedAt),
      ),
    );
  return row ? { ...row.item, firstSeenAt: row.firstSeenAt, addedBy: row.addedBy } : null;
}

/** The item shown in the community, or NotFoundError if it is absent or removed there. */
export async function requireItemInCommunity(db: Db, itemId: string, communityId: string) {
  const item = await getItemInCommunity(db, itemId, communityId);
  if (!item) throw new NotFoundError("This isn't in this community (anymore)");
  return item;
}

export type RestaurantMatch = { id: string; title: string; city: string | null; exact: boolean };

/**
 * Restaurants shown in the community whose name contains `name`, case-insensitive,
 * exact matches first. Hand-entered restaurants have no external id, so this is
 * their only duplicate check.
 */
export async function findRestaurantsByName(
  db: Db,
  communityId: string,
  name: string,
  limit = 5,
): Promise<RestaurantMatch[]> {
  const query = name.trim();
  if (!query) return [];
  const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const exact = sql<boolean>`lower(${items.title}) = lower(${query})`;
  return db
    .select({ id: items.id, title: items.title, city: items.city, exact })
    .from(items)
    .innerJoin(
      communityItems,
      and(
        eq(communityItems.itemId, items.id),
        eq(communityItems.communityId, communityId),
        isNull(communityItems.removedAt),
      ),
    )
    .where(and(eq(items.category, "restaurant"), ilike(items.title, pattern)))
    .orderBy(desc(exact), asc(items.title))
    .limit(limit);
}

/** Search results already shown in the community, so the add page can link to them instead. */
export async function findItemsInCommunityByExternalIds(
  db: Db,
  communityId: string,
  source: Source,
  externalIds: string[],
): Promise<Item[]> {
  if (externalIds.length === 0) return [];
  const rows = await db
    .select({ item: items })
    .from(items)
    .innerJoin(
      communityItems,
      and(
        eq(communityItems.itemId, items.id),
        eq(communityItems.communityId, communityId),
        isNull(communityItems.removedAt),
      ),
    )
    .where(and(eq(items.source, source), inArray(items.externalId, externalIds)));
  return rows.map((r) => r.item);
}

export type RestaurantPatch = {
  title?: string;
  city?: string | null;
  mapsUrl?: string | null;
  description?: string | null;
};

/**
 * Whoever added the restaurant, or an admin of the community, may edit it. The
 * actor must be an active member and the restaurant shown in that community.
 */
export async function editRestaurant(
  db: Db,
  actorId: string,
  target: { communityId: string; itemId: string },
  patch: RestaurantPatch,
): Promise<Item> {
  const { itemId } = target;
  return db.transaction(async (tx) => {
    const membership = await requireMember(tx, actorId, target.communityId);
    await requireItemInCommunity(tx, itemId, target.communityId);
    const [item] = await tx.select().from(items).where(eq(items.id, itemId)).for("update");
    assertCanEditRestaurant(actorId, item, membership.role === "admin");

    const next = normalizeRestaurantInput({
      title: patch.title ?? item.title,
      city: patch.city === undefined ? item.city : patch.city,
      mapsUrl: patch.mapsUrl === undefined ? item.mapsUrl : patch.mapsUrl,
      description: patch.description === undefined ? item.description : patch.description,
    });
    const [updated] = await tx
      .update(items)
      .set({ ...next, updatedAt: sql`now()` })
      .where(eq(items.id, itemId))
      .returning();

    const before = { title: item.title, city: item.city, mapsUrl: item.mapsUrl, description: item.description };
    await logActivity(tx, { actorId, type: "restaurant_edited", itemId, data: { before, after: next } });
    return updated;
  });
}

/**
 * Admin only. Removes the item from this community and soft-deletes the
 * community's comments on it. The shared item and people's records stay, and
 * nobody can record it here any more; a member adding it again brings it back.
 */
export async function removeItemFromCommunity(
  db: Db,
  actorId: string,
  input: { communityId: string; itemId: string },
): Promise<{ category: Category }> {
  return db.transaction(async (tx) => {
    await requireAdmin(tx, actorId, input.communityId);
    const removed = await tx
      .update(communityItems)
      .set({ removedAt: sql`now()` })
      .where(
        and(
          eq(communityItems.communityId, input.communityId),
          eq(communityItems.itemId, input.itemId),
          isNull(communityItems.removedAt),
        ),
      )
      .returning();
    if (removed.length === 0) throw new NotFoundError("Item not found in this community");

    const deletedComments = await tx
      .update(comments)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(comments.communityId, input.communityId),
          eq(comments.itemId, input.itemId),
          isNull(comments.deletedAt),
        ),
      )
      .returning({ id: comments.id });
    await logActivity(tx, {
      actorId,
      type: "item_removed",
      communityId: input.communityId,
      itemId: input.itemId,
      data: { commentsDeleted: deletedComments.length },
    });
    const [{ category }] = await tx.select({ category: items.category }).from(items).where(eq(items.id, input.itemId));
    return { category };
  });
}
