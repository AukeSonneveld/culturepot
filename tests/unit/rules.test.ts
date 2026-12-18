import { describe, expect, it } from "vitest";
import { CATEGORIES, getCategoryBySlug } from "@/lib/categories";
import { ForbiddenError, InvalidError, NotFoundError } from "@/server/errors";
import {
  DELETED_COMMENT_BODY,
  HOT_HALF_LIFE_HOURS,
  type RecordState,
  applyRecordChange,
  assertCanDeleteComment,
  assertCanEditComment,
  assertCanEditRestaurant,
  buildCommentThreads,
  emailDomain,
  googleWorkspaceDomain,
  isRefusedGoogleSignIn,
  hotScore,
  hotWeight,
  isUuid,
  isInPeriod,
  normalizeRestaurantInput,
  parseId,
  parseAdminEmails,
  periodStart,
  tmdbExternalId,
  validateCommentBody,
  validateExternalItem,
  validateRating,
  validateReplyParent,
} from "@/server/rules";

const now = new Date("2026-06-01T12:00:00Z");
const earlier = new Date("2026-05-01T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("applyRecordChange", () => {
  const done: RecordState = {
    status: "done",
    reaction: "like",
    rating: 8,
    reactedAt: earlier,
    ratedAt: earlier,
  };

  it("creates a done record when reacting without a record", () => {
    expect(applyRecordChange(null, { kind: "reaction", reaction: "like" }, now)).toEqual({
      status: "done",
      reaction: "like",
      rating: null,
      reactedAt: now,
      ratedAt: null,
    });
  });

  it("creates a done record when rating without a record", () => {
    expect(applyRecordChange(null, { kind: "rating", rating: 7 }, now)).toMatchObject({
      status: "done",
      rating: 7,
      ratedAt: now,
    });
  });

  it("moves a want record to done when reacting or rating", () => {
    const want: RecordState = { ...done, status: "want", reaction: null, rating: null };
    expect(applyRecordChange(want, { kind: "reaction", reaction: "dislike" }, now)?.status).toBe("done");
    expect(applyRecordChange(want, { kind: "rating", rating: 3 }, now)?.status).toBe("done");
  });

  it("clears reaction and rating when switching to want", () => {
    expect(applyRecordChange(done, { kind: "status", status: "want" }, now)).toEqual({
      status: "want",
      reaction: null,
      rating: null,
      reactedAt: now,
      ratedAt: now,
    });
  });

  it("keeps reaction and rating when setting done", () => {
    expect(applyRecordChange(done, { kind: "status", status: "done" }, now)).toEqual(done);
  });

  it("creates a plain want or done record", () => {
    expect(applyRecordChange(null, { kind: "status", status: "want" }, now)?.status).toBe("want");
    expect(applyRecordChange(null, { kind: "status", status: "done" }, now)).toMatchObject({
      status: "done",
      reaction: null,
      rating: null,
    });
  });

  it("keeps the timestamp when the reaction does not change", () => {
    expect(applyRecordChange(done, { kind: "reaction", reaction: "like" }, now)?.reactedAt).toBe(earlier);
  });

  it("clearing a reaction keeps status done and stamps the change", () => {
    expect(applyRecordChange(done, { kind: "reaction", reaction: null }, now)).toMatchObject({
      status: "done",
      reaction: null,
      rating: 8,
      reactedAt: now,
    });
  });

  it("clearing on a missing record creates nothing", () => {
    expect(applyRecordChange(null, { kind: "reaction", reaction: null }, now)).toBeNull();
    expect(applyRecordChange(null, { kind: "rating", rating: null }, now)).toBeNull();
  });

  it("rejects invalid ratings", () => {
    expect(() => applyRecordChange(null, { kind: "rating", rating: 11 }, now)).toThrow(InvalidError);
  });
});

describe("validateRating", () => {
  it.each([1, 5, 10, null])("accepts %s", (rating) => {
    expect(() => validateRating(rating)).not.toThrow();
  });
  it.each([0, 11, -1, 2.5, Number.NaN])("rejects %s", (rating) => {
    expect(() => validateRating(rating)).toThrow(InvalidError);
  });
});

describe("periods", () => {
  it("uses rolling windows of 7, 30 and 365 days", () => {
    expect(periodStart("week", now)).toEqual(new Date(now.getTime() - 7 * DAY));
    expect(periodStart("month", now)).toEqual(new Date(now.getTime() - 30 * DAY));
    expect(periodStart("year", now)).toEqual(new Date(now.getTime() - 365 * DAY));
    expect(periodStart("all", now)).toBeNull();
  });

  it("includes the boundaries and excludes just outside them", () => {
    const start = periodStart("week", now)!;
    expect(isInPeriod(start, "week", now)).toBe(true);
    expect(isInPeriod(now, "week", now)).toBe(true);
    expect(isInPeriod(new Date(start.getTime() - 1), "week", now)).toBe(false);
    expect(isInPeriod(new Date(now.getTime() + 1), "week", now)).toBe(false);
    expect(isInPeriod(new Date("2001-01-01"), "all", now)).toBe(true);
  });
});

describe("hot", () => {
  it("halves a reaction's weight every half-life", () => {
    expect(HOT_HALF_LIFE_HOURS).toBe(72);
    expect(hotWeight("like", 0)).toBe(1);
    expect(hotWeight("like", 72)).toBeCloseTo(0.5);
    expect(hotWeight("like", 144)).toBeCloseTo(0.25);
    expect(hotWeight("dislike", 72)).toBeCloseTo(-0.5);
  });

  it("sums decayed reactions and ignores future ones", () => {
    const at = (hours: number) => new Date(now.getTime() - hours * HOUR);
    expect(
      hotScore(
        [
          { reaction: "like", reactedAt: at(0) },
          { reaction: "like", reactedAt: at(72) },
          { reaction: "dislike", reactedAt: at(144) },
          { reaction: "like", reactedAt: new Date(now.getTime() + HOUR) },
        ],
        now,
      ),
    ).toBeCloseTo(1 + 0.5 - 0.25);
    expect(hotScore([], now)).toBe(0);
  });

  it("ranks several recent likes above one fresh like", () => {
    const at = (hours: number) => new Date(now.getTime() - hours * HOUR);
    const fresh = hotScore([{ reaction: "like", reactedAt: at(0) }], now);
    const recent = hotScore(
      [24, 30, 36].map((h) => ({ reaction: "like" as const, reactedAt: at(h) })),
      now,
    );
    expect(recent).toBeGreaterThan(fresh);
  });
});

describe("comments", () => {
  const target = { itemId: "i1", communityId: "c1" };
  const topLevel = { parentId: null, itemId: "i1", communityId: "c1", deletedAt: null };

  it("accepts a reply to a top-level comment", () => {
    expect(() => validateReplyParent(topLevel, target)).not.toThrow();
  });

  it("rejects a reply to a reply", () => {
    expect(() => validateReplyParent({ ...topLevel, parentId: "p" }, target)).toThrow(/reply to a reply/);
  });

  it("rejects a parent on another item or community, or a deleted one", () => {
    expect(() => validateReplyParent({ ...topLevel, itemId: "i2" }, target)).toThrow(InvalidError);
    expect(() => validateReplyParent({ ...topLevel, communityId: "c2" }, target)).toThrow(InvalidError);
    expect(() => validateReplyParent({ ...topLevel, deletedAt: now }, target)).toThrow(NotFoundError);
    expect(() => validateReplyParent(null, target)).toThrow(NotFoundError);
  });

  it("validates bodies", () => {
    expect(validateCommentBody("  hi  ")).toBe("hi");
    expect(() => validateCommentBody("   ")).toThrow(InvalidError);
    expect(() => validateCommentBody("x".repeat(5001))).toThrow(InvalidError);
  });

  it("shows deleted comments with replies as [deleted] and drops the rest", () => {
    const row = (id: string, parentId: string | null, deleted = false) => ({
      id,
      parentId,
      body: `body ${id}`,
      createdAt: now,
      editedAt: null,
      deletedAt: deleted ? now : null,
      author: { name: id },
    });
    const threads = buildCommentThreads([
      row("a", null, true),
      row("a1", "a"),
      row("b", null, true),
      row("c", null),
      row("c1", "c", true),
      row("c2", "c"),
    ]);
    expect(threads.map((t) => t.id)).toEqual(["a", "c"]);
    expect(threads[0]).toMatchObject({ body: DELETED_COMMENT_BODY, author: null, deleted: true });
    expect(threads[0].replies.map((r) => r.id)).toEqual(["a1"]);
    expect(threads[1].replies.map((r) => r.id)).toEqual(["c2"]);
  });

  it("lets only the author edit and the author or an admin delete", () => {
    const comment = { userId: "u1", deletedAt: null };
    expect(() => assertCanEditComment("u1", comment)).not.toThrow();
    expect(() => assertCanEditComment("u2", comment)).toThrow(ForbiddenError);
    expect(() => assertCanDeleteComment("u2", comment, false)).toThrow(ForbiddenError);
    expect(() => assertCanDeleteComment("u2", comment, true)).not.toThrow();
    expect(() => assertCanEditComment("u1", { ...comment, deletedAt: now })).toThrow(NotFoundError);
  });
});

describe("items", () => {
  it("builds and checks TMDB external ids per media type", () => {
    expect(tmdbExternalId("movie", 693134)).toBe("movie:693134");
    const movie = { category: "movie", source: "tmdb", externalId: "movie:1", title: "Dune" };
    expect(() => validateExternalItem(movie)).not.toThrow();
    expect(() => validateExternalItem({ ...movie, externalId: "tv:1" })).toThrow(InvalidError);
    expect(() => validateExternalItem({ ...movie, category: "series", externalId: "tv:1" })).not.toThrow();
    expect(() => validateExternalItem({ ...movie, source: "openlibrary" })).toThrow(InvalidError);
    expect(() =>
      validateExternalItem({ category: "book", source: "openlibrary", externalId: "OL1W", title: "B" }),
    ).not.toThrow();
  });

  it("normalizes restaurants", () => {
    expect(normalizeRestaurantInput({ title: " Café ", city: " ", mapsUrl: "", description: " Cosy " })).toEqual({
      title: "Café",
      city: null,
      mapsUrl: null,
      description: "Cosy",
    });
    expect(() => normalizeRestaurantInput({ title: "" })).toThrow(InvalidError);
    expect(() => normalizeRestaurantInput({ title: "x", mapsUrl: "javascript:alert(1)" })).toThrow(
      InvalidError,
    );
  });

  it("caps restaurant fields at their max length", () => {
    const url = (length: number) => `https://maps.app.goo.gl/${"a".repeat(length - 24)}`;
    const atMax = {
      title: "t".repeat(200),
      city: "c".repeat(100),
      mapsUrl: url(2000),
      description: "d".repeat(2000),
    };
    expect(normalizeRestaurantInput(atMax)).toEqual(atMax);
    // Trimmed before measuring.
    expect(() => normalizeRestaurantInput({ title: ` ${"t".repeat(200)} ` })).not.toThrow();
    expect(() => normalizeRestaurantInput({ ...atMax, title: "t".repeat(201) })).toThrow(/name is longer than 200/);
    expect(() => normalizeRestaurantInput({ ...atMax, city: "c".repeat(101) })).toThrow(/city is longer than 100/);
    expect(() => normalizeRestaurantInput({ ...atMax, mapsUrl: url(2001) })).toThrow(/maps link is longer than 2000/);
    expect(() => normalizeRestaurantInput({ ...atMax, description: "d".repeat(2001) })).toThrow(
      /description is longer than 2000/,
    );
  });

  it("lets the creator or an admin edit a restaurant", () => {
    const item = { category: "restaurant", createdBy: "u1" };
    expect(() => assertCanEditRestaurant("u1", item, false)).not.toThrow();
    expect(() => assertCanEditRestaurant("u2", item, true)).not.toThrow();
    expect(() => assertCanEditRestaurant("u2", item, false)).toThrow(ForbiddenError);
    expect(() => assertCanEditRestaurant("u1", { ...item, category: "movie" }, false)).toThrow(
      InvalidError,
    );
  });
});

describe("users", () => {
  it("parses admin emails and email domains", () => {
    expect(parseAdminEmails(" A@Breeze.social, ,b@x.com ")).toEqual(["a@breeze.social", "b@x.com"]);
    expect(parseAdminEmails(undefined)).toEqual([]);
    expect(emailDomain("Anna@Breeze.Social")).toBe("breeze.social");
    expect(emailDomain("nope")).toBe("");
  });

  it("only lets a Google Workspace account of the email's domain auto-join", () => {
    expect(googleWorkspaceDomain("Anna@Breeze.social", "breeze.social")).toBe("breeze.social");
    expect(googleWorkspaceDomain("anna@breeze.social", "BREEZE.SOCIAL")).toBe("breeze.social");
    // A personal Google account with a work address has no hd claim.
    expect(googleWorkspaceDomain("anna@breeze.social", undefined)).toBeNull();
    expect(googleWorkspaceDomain("anna@breeze.social", "")).toBeNull();
    // A Workspace account whose address is at another domain.
    expect(googleWorkspaceDomain("anna@breeze.social", "other.com")).toBeNull();
    expect(googleWorkspaceDomain("anna@gmail.com", undefined)).toBeNull();
    expect(googleWorkspaceDomain("nope", "breeze.social")).toBeNull();
  });

  it("refuses a Google account at a community's domain that isn't that domain's Workspace", () => {
    const domains = ["breeze.social", "Other.org"];
    // A personal Google account registered with a work address.
    expect(isRefusedGoogleSignIn("anna@breeze.social", undefined, domains)).toBe(true);
    expect(isRefusedGoogleSignIn("Anna@Breeze.Social", "", domains)).toBe(true);
    expect(isRefusedGoogleSignIn("bob@other.org", undefined, domains)).toBe(true);
    expect(isRefusedGoogleSignIn("anna@breeze.social", "elsewhere.com", domains)).toBe(true);
    // The Workspace account itself.
    expect(isRefusedGoogleSignIn("anna@breeze.social", "breeze.social", domains)).toBe(false);
    // Addresses at no community's domain sign in (and see "No access yet").
    expect(isRefusedGoogleSignIn("anna@gmail.com", undefined, domains)).toBe(false);
    expect(isRefusedGoogleSignIn("anna@breeze.social", undefined, [])).toBe(false);
    expect(isRefusedGoogleSignIn("nope", undefined, domains)).toBe(false);
  });
});

describe("categories", () => {
  it("has the four categories with unique slugs", () => {
    expect(CATEGORIES.map((c) => c.slug)).toEqual(["movies", "series", "books", "restaurants"]);
    expect(getCategoryBySlug("books")).toMatchObject({ wantLabel: "Want to read", doneLabel: "Read" });
    expect(getCategoryBySlug("restaurants")?.source).toBe("manual");
  });
});

describe("ids", () => {
  it("accepts UUIDs and rejects anything Postgres can't cast", () => {
    const id = "507dbc03-430a-4183-958e-4a1629974b30";
    expect(isUuid(id)).toBe(true);
    expect(isUuid(id.toUpperCase())).toBe(true);
    expect(parseId(id)).toBe(id);
    for (const bad of ["", "abc", "1", `${id}x`, "507dbc03430a4183958e4a1629974b30", "' or 1=1"]) {
      expect(isUuid(bad)).toBe(false);
      expect(() => parseId(bad)).toThrow(NotFoundError);
    }
  });
});
