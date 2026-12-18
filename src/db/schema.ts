import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();

export const categoryEnum = pgEnum("item_category", ["movie", "series", "book", "restaurant"]);
export const sourceEnum = pgEnum("item_source", ["tmdb", "openlibrary", "manual"]);
export const roleEnum = pgEnum("membership_role", ["member", "admin"]);
export const statusEnum = pgEnum("record_status", ["want", "done"]);
export const reactionEnum = pgEnum("record_reaction", ["like", "dislike"]);
export const activityTypeEnum = pgEnum("activity_type", [
  "item_added",
  "record_status",
  "record_reaction",
  "record_rating",
  "record_cleared",
  "comment_added",
  "comment_edited",
  "comment_deleted",
  "item_removed",
  "member_joined",
  "member_removed",
  "member_made_admin",
  "restaurant_edited",
]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Always stored lowercased (see upsertUser).
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    image: text("image"),
    createdAt: createdAt(),
  },
  (t) => [check("users_email_lowercase", sql`${t.email} = lower(${t.email})`)],
);

export const communities = pgTable("communities", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  // People signing in with an email at this domain join automatically, e.g. "breeze.social".
  emailDomain: text("email_domain"),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    communityId: uuid("community_id")
      .notNull()
      .references(() => communities.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: roleEnum("role").notNull().default("member"),
    joinedAt: timestamptz("joined_at").notNull().defaultNow(),
    // Kept instead of deleted, so auto-join does not re-add a removed person.
    removedAt: timestamptz("removed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.communityId, t.userId] }),
    index("memberships_user_idx").on(t.userId),
  ],
);

export const items = pgTable(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    category: categoryEnum("category").notNull(),
    source: sourceEnum("source").notNull(),
    // TMDB ids are per media type, so tmdb external ids carry it: "movie:693134", "tv:1396".
    // Open Library uses the work key, e.g. "OL45804W". Null for manual items.
    externalId: text("external_id"),
    title: text("title").notNull(),
    year: integer("year"),
    // Director for movies, creator for series, author for books.
    creator: text("creator"),
    posterUrl: text("poster_url"),
    description: text("description"),
    // Restaurant fields.
    city: text("city"),
    mapsUrl: text("maps_url"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("items_source_external_id_unique").on(t.source, t.externalId),
    check(
      "items_external_id_matches_source",
      sql`(${t.source} = 'manual') = (${t.externalId} is null)`,
    ),
  ],
);

export const records = pgTable(
  "records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    status: statusEnum("status").notNull(),
    reaction: reactionEnum("reaction"),
    // Half stars: 1 = ½ star ... 10 = 5 stars.
    rating: smallint("rating"),
    // When the reaction / rating last changed (also set when cleared).
    reactedAt: timestamptz("reacted_at"),
    ratedAt: timestamptz("rated_at"),
    createdAt: createdAt(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("records_user_item_unique").on(t.userId, t.itemId),
    index("records_item_idx").on(t.itemId),
    check("records_rating_range", sql`${t.rating} between 1 and 10`),
    check(
      "records_reaction_rating_imply_done",
      sql`(${t.reaction} is null and ${t.rating} is null) or ${t.status} = 'done'`,
    ),
  ],
);

export const communityItems = pgTable(
  "community_items",
  {
    communityId: uuid("community_id")
      .notNull()
      .references(() => communities.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    // When the item (re)appeared in this community; drives the "New" sort.
    firstSeenAt: timestamptz("first_seen_at").notNull().defaultNow(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    // Set when an admin removes the item from this community.
    removedAt: timestamptz("removed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.communityId, t.itemId] }),
    index("community_items_first_seen_idx").on(t.communityId, t.firstSeenAt.desc()),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => communities.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // One level of replies; the domain layer rejects replies to replies.
    parentId: uuid("parent_id").references((): AnyPgColumn => comments.id),
    body: text("body").notNull(),
    createdAt: createdAt(),
    editedAt: timestamptz("edited_at"),
    deletedAt: timestamptz("deleted_at"),
  },
  (t) => [
    index("comments_item_idx").on(t.communityId, t.itemId, t.createdAt),
    index("comments_parent_idx").on(t.parentId),
  ],
);

// Append-only: domain code only inserts.
export const activityLog = pgTable(
  "activity_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    communityId: uuid("community_id").references(() => communities.id),
    itemId: uuid("item_id").references(() => items.id),
    type: activityTypeEnum("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("activity_log_community_idx").on(t.communityId, t.createdAt.desc()),
    index("activity_log_item_idx").on(t.itemId),
  ],
);

export type User = typeof users.$inferSelect;
export type Community = typeof communities.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type Item = typeof items.$inferSelect;
export type ItemRecord = typeof records.$inferSelect;
export type CommunityItem = typeof communityItems.$inferSelect;
export type Comment = typeof comments.$inferSelect;
export type Activity = typeof activityLog.$inferSelect;

export type Category = (typeof categoryEnum.enumValues)[number];
export type Source = (typeof sourceEnum.enumValues)[number];
export type Role = (typeof roleEnum.enumValues)[number];
export type RecordStatus = (typeof statusEnum.enumValues)[number];
export type Reaction = (typeof reactionEnum.enumValues)[number];
export type ActivityType = (typeof activityTypeEnum.enumValues)[number];
