// Pure rule logic, unit-testable without a database.
import type { Reaction, RecordStatus } from "@/db/schema";
import { ForbiddenError, InvalidError, NotFoundError } from "./errors";

// ---------------------------------------------------------------------------
// Ids

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids are UUIDs; Postgres rejects anything else with an error instead of "not found". */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** The id, or NotFoundError if it can't be one (checked before it reaches a query). */
export function parseId(value: string): string {
  if (!isUuid(value)) throw new NotFoundError("This doesn't exist (anymore)");
  return value;
}

// ---------------------------------------------------------------------------
// Records

export type RecordState = {
  status: RecordStatus;
  reaction: Reaction | null;
  rating: number | null;
  reactedAt: Date | null;
  ratedAt: Date | null;
};

export type RecordChange =
  | { kind: "status"; status: RecordStatus }
  | { kind: "reaction"; reaction: Reaction | null }
  | { kind: "rating"; rating: number | null };

/** Ratings are half stars stored as 1 (½ star) to 10 (5 stars). */
export function validateRating(rating: number | null): void {
  if (rating === null) return;
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    throw new InvalidError("Rating must be a whole number from 1 to 10");
  }
}

/**
 * The record after a change. Reaction or rating imply status done; switching to
 * want clears both. Returns null when there is no record and the change only
 * clears something (nothing to create).
 */
export function applyRecordChange(
  current: RecordState | null,
  change: RecordChange,
  now: Date,
): RecordState | null {
  const empty: RecordState = {
    status: "done",
    reaction: null,
    rating: null,
    reactedAt: null,
    ratedAt: null,
  };

  switch (change.kind) {
    case "status": {
      const base = current ?? { ...empty, status: change.status };
      if (change.status === "done") return { ...base, status: "done" };
      return {
        status: "want",
        reaction: null,
        rating: null,
        reactedAt: base.reaction !== null ? now : base.reactedAt,
        ratedAt: base.rating !== null ? now : base.ratedAt,
      };
    }
    case "reaction": {
      if (!current && change.reaction === null) return null;
      const base = current ?? empty;
      if (base.reaction === change.reaction) return base;
      return {
        ...base,
        status: change.reaction ? "done" : base.status,
        reaction: change.reaction,
        reactedAt: now,
      };
    }
    case "rating": {
      validateRating(change.rating);
      if (!current && change.rating === null) return null;
      const base = current ?? empty;
      if (base.rating === change.rating) return base;
      return {
        ...base,
        status: change.rating !== null ? "done" : base.status,
        rating: change.rating,
        ratedAt: now,
      };
    }
  }
}

export function isSameRecord(a: RecordState | null, b: RecordState | null): boolean {
  if (a === null || b === null) return a === b;
  return a.status === b.status && a.reaction === b.reaction && a.rating === b.rating;
}

// ---------------------------------------------------------------------------
// Ranking

export type TopPeriod = "week" | "month" | "year" | "all";

/** Rolling windows, in days. */
export const PERIOD_DAYS: Record<Exclude<TopPeriod, "all">, number> = {
  week: 7,
  month: 30,
  year: 365,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the rolling period ending at `now`, or null for all time. */
export function periodStart(period: TopPeriod, now: Date): Date | null {
  if (period === "all") return null;
  return new Date(now.getTime() - PERIOD_DAYS[period] * DAY_MS);
}

/** Whether a reaction at `reactedAt` counts for Top in `period` (start and now inclusive). */
export function isInPeriod(reactedAt: Date, period: TopPeriod, now: Date): boolean {
  const start = periodStart(period, now);
  return reactedAt <= now && (start === null || reactedAt >= start);
}

/** Hot: a reaction's weight halves every HOT_HALF_LIFE_HOURS. A constant to tune. */
export const HOT_HALF_LIFE_HOURS = 72;

export function hotWeight(reaction: Reaction, ageHours: number): number {
  const sign = reaction === "like" ? 1 : -1;
  return sign * 0.5 ** (ageHours / HOT_HALF_LIFE_HOURS);
}

/** Sum of decayed reaction weights. Reactions after `now` are ignored, as in the SQL. */
export function hotScore(
  reactions: readonly { reaction: Reaction; reactedAt: Date }[],
  now: Date,
): number {
  let score = 0;
  for (const r of reactions) {
    if (r.reactedAt > now) continue;
    score += hotWeight(r.reaction, (now.getTime() - r.reactedAt.getTime()) / 3_600_000);
  }
  return score;
}

// ---------------------------------------------------------------------------
// Comments

export const MAX_COMMENT_LENGTH = 5000;
export const DELETED_COMMENT_BODY = "[deleted]";

/** Returns the trimmed body, or throws if empty or too long. */
export function validateCommentBody(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) throw new InvalidError("Comment cannot be empty");
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new InvalidError(`Comment is longer than ${MAX_COMMENT_LENGTH} characters`);
  }
  return trimmed;
}

type ParentComment = {
  parentId: string | null;
  itemId: string;
  communityId: string;
  deletedAt: Date | null;
};

/** One level of replies: the parent must be a live top-level comment on the same item page. */
export function validateReplyParent(
  parent: ParentComment | null,
  target: { itemId: string; communityId: string },
): void {
  if (!parent || parent.deletedAt) throw new NotFoundError("The comment you reply to is gone");
  if (parent.itemId !== target.itemId || parent.communityId !== target.communityId) {
    throw new InvalidError("A reply must be on the same item and community as its comment");
  }
  if (parent.parentId !== null) throw new InvalidError("You cannot reply to a reply");
}

export type CommentRow<A> = {
  id: string;
  parentId: string | null;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  author: A;
};

export type CommentView<A> = {
  id: string;
  parentId: string | null;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  deleted: boolean;
  /** Null for a deleted comment shown as "[deleted]". */
  author: A | null;
};

export type CommentThread<A> = CommentView<A> & { replies: CommentView<A>[] };

/**
 * Groups rows (oldest first) into threads. A deleted comment with live replies
 * shows as "[deleted]" without author; deleted comments without replies are left out.
 */
export function buildCommentThreads<A>(rows: readonly CommentRow<A>[]): CommentThread<A>[] {
  const view = (row: CommentRow<A>): CommentView<A> => ({
    id: row.id,
    parentId: row.parentId,
    body: row.body,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    deleted: false,
    author: row.author,
  });

  const replies = new Map<string, CommentView<A>[]>();
  for (const row of rows) {
    if (row.parentId === null || row.deletedAt) continue;
    const list = replies.get(row.parentId) ?? [];
    list.push(view(row));
    replies.set(row.parentId, list);
  }

  const threads: CommentThread<A>[] = [];
  for (const row of rows) {
    if (row.parentId !== null) continue;
    const threadReplies = replies.get(row.id) ?? [];
    if (row.deletedAt) {
      if (threadReplies.length === 0) continue;
      threads.push({
        ...view(row),
        body: DELETED_COMMENT_BODY,
        editedAt: null,
        deleted: true,
        author: null,
        replies: threadReplies,
      });
    } else {
      threads.push({ ...view(row), replies: threadReplies });
    }
  }
  return threads;
}

// ---------------------------------------------------------------------------
// Permissions

export function assertCanEditComment(
  actorId: string,
  comment: { userId: string; deletedAt: Date | null },
): void {
  if (comment.deletedAt) throw new NotFoundError("Comment not found");
  if (comment.userId !== actorId) throw new ForbiddenError("You can only edit your own comments");
}

export function assertCanDeleteComment(
  actorId: string,
  comment: { userId: string; deletedAt: Date | null },
  actorIsAdmin: boolean,
): void {
  if (comment.deletedAt) throw new NotFoundError("Comment not found");
  if (comment.userId !== actorId && !actorIsAdmin) {
    throw new ForbiddenError("Only the author or an admin can delete this comment");
  }
}

export function assertCanEditRestaurant(
  actorId: string,
  item: { category: string; createdBy: string },
  actorIsAdmin: boolean,
): void {
  if (item.category !== "restaurant") throw new InvalidError("Only restaurants can be edited");
  if (item.createdBy !== actorId && !actorIsAdmin) {
    throw new ForbiddenError("Only whoever added this restaurant or an admin can edit it");
  }
}

// ---------------------------------------------------------------------------
// Restaurants

export type RestaurantInput = {
  title: string;
  city?: string | null;
  mapsUrl?: string | null;
  description?: string | null;
};

export const RESTAURANT_MAX_LENGTH = { title: 200, city: 100, mapsUrl: 2000, description: 2000 } as const;

const FIELD_NAMES = { title: "The name", city: "The city", mapsUrl: "The maps link", description: "The description" };

/** Trims fields; requires a name, an http(s) maps link if one is given, and no field over its max length. */
export function normalizeRestaurantInput(input: RestaurantInput): {
  title: string;
  city: string | null;
  mapsUrl: string | null;
  description: string | null;
} {
  const title = input.title.trim();
  if (!title) throw new InvalidError("A restaurant needs a name");
  const city = input.city?.trim() || null;
  const mapsUrl = input.mapsUrl?.trim() || null;
  const description = input.description?.trim() || null;
  const values = { title, city, mapsUrl, description };
  for (const field of Object.keys(RESTAURANT_MAX_LENGTH) as (keyof typeof RESTAURANT_MAX_LENGTH)[]) {
    const max = RESTAURANT_MAX_LENGTH[field];
    if ((values[field]?.length ?? 0) > max) {
      throw new InvalidError(`${FIELD_NAMES[field]} is longer than ${max} characters`);
    }
  }
  if (mapsUrl) {
    let url: URL;
    try {
      url = new URL(mapsUrl);
    } catch {
      throw new InvalidError("The maps link is not a valid URL");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new InvalidError("The maps link must start with http(s)://");
    }
  }
  return values;
}

// ---------------------------------------------------------------------------
// Users and membership

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : normalizeEmail(email.slice(at + 1));
}

/**
 * The domain a Google account may auto-join communities with: its email domain, but
 * only when Google's `hd` (hosted domain) claim says the account belongs to that
 * domain's Google Workspace. A personal Google account registered with a work
 * address has no `hd`, so it gets null and signs in without joining anything.
 */
export function googleWorkspaceDomain(email: string, hd: unknown): string | null {
  const domain = emailDomain(email);
  if (!domain || typeof hd !== "string") return null;
  return normalizeEmail(hd) === domain ? domain : null;
}

/**
 * Whether a Google sign-in is refused: its email is at a community's email domain,
 * but Google doesn't confirm (with `hd`) that the account belongs to that domain's
 * Workspace, e.g. a personal Google account registered with a @breeze.social
 * address. Anyone else may sign in, including people who get no access.
 */
export function isRefusedGoogleSignIn(email: string, hd: unknown, communityDomains: readonly string[]): boolean {
  const domain = emailDomain(email);
  const atCommunityDomain = domain !== "" && communityDomains.some((d) => normalizeEmail(d) === domain);
  return atCommunityDomain && googleWorkspaceDomain(email, hd) === null;
}

/** Parses INITIAL_ADMIN_EMAILS ("a@x.com, b@y.com") into lowercased emails. */
export function parseAdminEmails(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map(normalizeEmail)
    .filter((email) => email.length > 0);
}

// ---------------------------------------------------------------------------
// Items

/** TMDB ids are only unique per media type, so the stored external id includes it. */
export function tmdbExternalId(mediaType: "movie" | "tv", tmdbId: number | string): string {
  return `${mediaType}:${tmdbId}`;
}

const TMDB_PREFIX = { movie: "movie:", series: "tv:" } as const;

/** Checks that the category, source and external id belong together. */
export function validateExternalItem(input: {
  category: string;
  source: string;
  externalId: string;
  title: string;
}): void {
  if (!input.title.trim()) throw new InvalidError("An item needs a title");
  if (!input.externalId.trim()) throw new InvalidError("An external item needs an external id");
  if (input.category === "movie" || input.category === "series") {
    if (input.source !== "tmdb") throw new InvalidError("Movies and series come from TMDB");
    const prefix = TMDB_PREFIX[input.category];
    if (!new RegExp(`^${prefix}\\d+$`).test(input.externalId)) {
      throw new InvalidError(`TMDB external id must look like "${prefix}123"`);
    }
  } else if (input.category === "book") {
    if (input.source !== "openlibrary") throw new InvalidError("Books come from Open Library");
  } else {
    throw new InvalidError(`${input.category} items are not added from an external source`);
  }
}
