import { expect, it } from "vitest";
import { type Reaction, records } from "@/db/schema";
import { addComment, deleteComment } from "@/server/comments";
import { removeItemFromCommunity } from "@/server/items";
import {
  getCommunityStats,
  getItemCommunityStats,
  getProfileLists,
  rankItems,
} from "@/server/ranking";
import { setRating, setReaction, setStatus } from "@/server/records";
import {
  addMember,
  daysAgo,
  describeDb,
  hoursAgo,
  makeCommunity,
  makeItem,
  makeUser,
  markRemoved,
  putReaction,
  setFirstSeen,
  setupTestDb,
} from "./helpers";

const db = setupTestDb();

async function setup(memberCount = 5) {
  const community = await makeCommunity(db);
  const members = [];
  for (let i = 0; i < memberCount; i++) {
    const user = await makeUser(db, `Member${i}`);
    await addMember(db, community.id, user.id, i === 0 ? "admin" : "member");
    members.push(user);
  }
  return { community, members };
}

const react = (userId: string, itemId: string, reaction: Reaction, at: Date) =>
  putReaction(db, userId, itemId, reaction, at);

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

describeDb("rankItems", () => {
  it("new: most recently appeared first", async () => {
    const { community, members } = await setup(1);
    const now = new Date();
    for (const [title, days] of [["Old", 10], ["Newest", 1], ["Middle", 5]] as const) {
      const item = await makeItem(db, members[0].id, title);
      await setFirstSeen(db, community.id, item.id, daysAgo(now, days));
    }
    const rows = await rankItems(db, { communityId: community.id, viewerId: members[0].id, sort: "new" });
    expect(titles(rows)).toEqual(["Newest", "Middle", "Old"]);
    expect(rows[0].score).toBeNull();
  });

  it("top: counts only reactions inside the rolling period", async () => {
    const { community, members } = await setup();
    const [m0, m1, m2] = members;
    const now = new Date();
    const a = await makeItem(db, m0.id, "A");
    const b = await makeItem(db, m0.id, "B");
    const c = await makeItem(db, m0.id, "C");
    const d = await makeItem(db, m0.id, "D");
    await makeItem(db, m0.id, "No reactions");
    await setFirstSeen(db, community.id, a.id, daysAgo(now, 300));
    await setFirstSeen(db, community.id, b.id, daysAgo(now, 200));

    await react(m0.id, a.id, "like", daysAgo(now, 2));
    await react(m1.id, a.id, "like", daysAgo(now, 2));
    await react(m0.id, b.id, "like", daysAgo(now, 20));
    await react(m1.id, b.id, "like", daysAgo(now, 2));
    await react(m0.id, c.id, "like", daysAgo(now, 200));
    await react(m1.id, c.id, "like", daysAgo(now, 200));
    await react(m2.id, c.id, "like", daysAgo(now, 200));
    await react(m0.id, d.id, "dislike", daysAgo(now, 1));
    // Just outside the week: counts for the month only.
    await react(m2.id, d.id, "like", daysAgo(now, 7.01));

    const top = (period: "week" | "month" | "year" | "all") =>
      rankItems(db, { communityId: community.id, viewerId: m0.id, sort: "top", period, now });

    const week = await top("week");
    expect(titles(week)).toEqual(["A", "B", "D"]);
    expect(week.map((r) => r.score)).toEqual([2, 1, -1]);
    // A and B tie at 2: B appeared more recently.
    expect(titles(await top("month"))).toEqual(["B", "A", "D"]);
    expect(titles(await top("year"))).toEqual(["C", "B", "A", "D"]);
    expect(titles(await top("all"))).toEqual(["C", "B", "A", "D"]);
  });

  it("counts only active members' records", async () => {
    const { community, members } = await setup(2);
    const [m0, m1] = members;
    const outsider = await makeUser(db, "Outsider");
    const leaver = await makeUser(db, "Leaver");
    await addMember(db, community.id, leaver.id);
    const now = new Date();

    const item = await makeItem(db, m0.id, "Counted");
    const other = await makeItem(db, m0.id, "Other");
    await react(m0.id, item.id, "like", hoursAgo(now, 1));
    await setRating(db, m1.id, { communityId: community.id, itemId: item.id, rating: 6 });
    await react(outsider.id, other.id, "like", hoursAgo(now, 1));
    await react(outsider.id, other.id, "like", hoursAgo(now, 1));
    await db.insert(records).values({ userId: outsider.id, itemId: item.id, status: "want" });
    await react(leaver.id, other.id, "like", hoursAgo(now, 1));
    await setRating(db, leaver.id, { communityId: community.id, itemId: item.id, rating: 1 });
    await markRemoved(db, community.id, leaver.id);

    const rows = await rankItems(db, {
      communityId: community.id,
      viewerId: m0.id,
      sort: "top",
      period: "all",
      now,
    });
    expect(titles(rows)).toEqual(["Counted"]);
    expect(rows[0]).toMatchObject({ likes: 1, dislikes: 0, wantCount: 0, ratingCount: 1, avgRating: 6 });

    const hot = await rankItems(db, { communityId: community.id, viewerId: m0.id, sort: "hot", now });
    expect(hot.find((r) => r.title === "Other")).toMatchObject({ likes: 0, score: 0 });
  });

  it("best: average rating, only items with at least 3 ratings", async () => {
    const { community, members } = await setup(4);
    const rate = async (title: string, ratings: number[]) => {
      const item = await makeItem(db, members[0].id, title);
      for (const [i, rating] of ratings.entries()) {
        await setRating(db, members[i].id, { communityId: community.id, itemId: item.id, rating });
      }
    };
    await rate("Two ratings", [10, 10]);
    await rate("Eight", [8, 8, 8]);
    await rate("Eight, more ratings", [8, 8, 8, 8]);
    await rate("Nine", [10, 9, 8]);

    const rows = await rankItems(db, { communityId: community.id, viewerId: members[0].id, sort: "best" });
    expect(titles(rows)).toEqual(["Nine", "Eight, more ratings", "Eight"]);
    expect(rows[0]).toMatchObject({ avgRating: 9, ratingCount: 3 });
  });

  it("hot: several recent likes beat one fresh like on an old item; ties newest first", async () => {
    const { community, members } = await setup(4);
    const now = new Date();
    const old = await makeItem(db, members[0].id, "Old with fresh like");
    const recent = await makeItem(db, members[0].id, "Recent likes");
    const disliked = await makeItem(db, members[0].id, "Disliked");
    const quietOld = await makeItem(db, members[0].id, "Quiet old");
    const quietNew = await makeItem(db, members[0].id, "Quiet new");
    await setFirstSeen(db, community.id, old.id, daysAgo(now, 300));
    await setFirstSeen(db, community.id, recent.id, daysAgo(now, 3));
    await setFirstSeen(db, community.id, quietOld.id, daysAgo(now, 50));
    await setFirstSeen(db, community.id, quietNew.id, daysAgo(now, 1));

    await react(members[0].id, old.id, "like", hoursAgo(now, 0.1));
    for (const [i, hours] of [24, 30, 36].entries()) {
      await react(members[i + 1].id, recent.id, "like", hoursAgo(now, hours));
    }
    await react(members[0].id, disliked.id, "dislike", hoursAgo(now, 1));

    const rows = await rankItems(db, { communityId: community.id, viewerId: members[0].id, sort: "hot", now });
    expect(titles(rows)).toEqual([
      "Recent likes",
      "Old with fresh like",
      "Quiet new",
      "Quiet old",
      "Disliked",
    ]);
    expect(rows[0].score).toBeGreaterThan(rows[1].score!);
    expect(rows[2].score).toBe(0);
    expect(rows[4].score).toBeLessThan(0);
  });

  it("hot: a score halves every 72 hours", async () => {
    const { community, members } = await setup(2);
    const now = new Date();
    const item = await makeItem(db, members[0].id, "Decaying");
    await react(members[0].id, item.id, "like", hoursAgo(now, 10));
    await react(members[1].id, item.id, "like", hoursAgo(now, 20));

    const scoreAt = async (at: Date) =>
      (await rankItems(db, { communityId: community.id, viewerId: members[0].id, sort: "hot", now: at }))[0]
        .score!;
    const today = await scoreAt(now);
    expect(today).toBeCloseTo(0.5 ** (10 / 72) + 0.5 ** (20 / 72), 6);
    expect(await scoreAt(new Date(now.getTime() + 72 * 3_600_000))).toBeCloseTo(today / 2, 6);
    expect(await scoreAt(new Date(now.getTime() + 144 * 3_600_000))).toBeCloseTo(today / 4, 6);
    // A reaction after `now` does not count yet.
    expect(await scoreAt(hoursAgo(now, 15))).toBeCloseTo(0.5 ** (5 / 72), 6);
  });

  it("filters category and removed items, and includes counts and the viewer's record", async () => {
    const { community, members } = await setup(2);
    const [m0, m1] = members;
    const movie = await makeItem(db, m0.id, "Movie");
    const book = await makeItem(db, m0.id, "Book", "book");
    const gone = await makeItem(db, m0.id, "Gone");
    await setStatus(db, m1.id, { communityId: community.id, itemId: movie.id, status: "want" });
    await setRating(db, m0.id, { communityId: community.id, itemId: movie.id, rating: 8 });
    await addComment(db, m1.id, { communityId: community.id, itemId: movie.id, body: "Great" });
    const deleted = await addComment(db, m1.id, { communityId: community.id, itemId: movie.id, body: "x" });
    await deleteComment(db, m1.id, { commentId: deleted.id });
    await removeItemFromCommunity(db, m0.id, { communityId: community.id, itemId: gone.id });

    const all = await rankItems(db, { communityId: community.id, viewerId: m0.id, sort: "new" });
    expect(titles(all).sort()).toEqual(["Book", "Movie"]);

    const movies = await rankItems(db, {
      communityId: community.id,
      viewerId: m0.id,
      sort: "new",
      category: "movie",
    });
    expect(movies).toHaveLength(1);
    expect(movies[0]).toMatchObject({
      title: "Movie",
      category: "movie",
      wantCount: 1,
      ratingCount: 1,
      avgRating: 8,
      commentCount: 1,
      viewer: { status: "done", reaction: null, rating: 8 },
    });
    const books = await rankItems(db, { communityId: community.id, viewerId: m0.id, sort: "new", category: "book" });
    expect(books.map((r) => r.id)).toEqual([book.id]);
    expect(books[0].viewer).toBeNull();
  });

  it("paginates with limit and offset", async () => {
    const { community, members } = await setup(1);
    const now = new Date();
    for (let i = 0; i < 5; i++) {
      const item = await makeItem(db, members[0].id, `Item ${i}`);
      await setFirstSeen(db, community.id, item.id, daysAgo(now, i));
    }
    const page = (offset: number) =>
      rankItems(db, { communityId: community.id, viewerId: members[0].id, sort: "new", limit: 2, offset });
    expect(titles(await page(0))).toEqual(["Item 0", "Item 1"]);
    expect(titles(await page(2))).toEqual(["Item 2", "Item 3"]);
    expect(titles(await page(4))).toEqual(["Item 4"]);
  });
});

describeDb("item, profile and community stats", () => {
  it("lists who liked, disliked, wants, did and rated, members only", async () => {
    const { community, members } = await setup(4);
    const [m0, m1, m2, m3] = members;
    const outsider = await makeUser(db, "Outsider");
    const item = await makeItem(db, m0.id, "Item");
    await setReaction(db, m0.id, { communityId: community.id, itemId: item.id, reaction: "like" });
    await setRating(db, m0.id, { communityId: community.id, itemId: item.id, rating: 9 });
    await setReaction(db, m1.id, { communityId: community.id, itemId: item.id, reaction: "dislike" });
    await setRating(db, m1.id, { communityId: community.id, itemId: item.id, rating: 4 });
    await setStatus(db, m2.id, { communityId: community.id, itemId: item.id, status: "want" });
    await setStatus(db, m3.id, { communityId: community.id, itemId: item.id, status: "done" });
    await putReaction(db, outsider.id, item.id, "like", new Date());

    const stats = await getItemCommunityStats(db, {
      itemId: item.id,
      communityId: community.id,
      viewerId: m0.id,
    });
    expect(stats).toMatchObject({ avgRating: 6.5, ratingCount: 2, likes: 1, dislikes: 1, wantCount: 1 });
    expect(stats.likedBy.map((p) => p.name)).toEqual(["Member0"]);
    expect(stats.dislikedBy.map((p) => p.name)).toEqual(["Member1"]);
    expect(stats.wants.map((p) => p.name)).toEqual(["Member2"]);
    expect(stats.done.map((p) => p.name).sort()).toEqual(["Member0", "Member1", "Member3"]);
    expect(stats.ratedBy.map((p) => [p.name, p.rating]).sort()).toEqual([
      ["Member0", 9],
      ["Member1", 4],
    ]);
    expect(stats.viewer).toEqual({ status: "done", reaction: "like", rating: 9 });
  });

  it("splits a member's profile into done and want lists", async () => {
    const { community, members } = await setup(1);
    const [m0] = members;
    const watched = await makeItem(db, m0.id, "Watched");
    const wanted = await makeItem(db, m0.id, "Wanted", "book");
    const removed = await makeItem(db, m0.id, "Removed");
    await setRating(db, m0.id, { communityId: community.id, itemId: watched.id, rating: 10 });
    await setStatus(db, m0.id, { communityId: community.id, itemId: wanted.id, status: "want" });
    await setStatus(db, m0.id, { communityId: community.id, itemId: removed.id, status: "done" });
    await removeItemFromCommunity(db, m0.id, { communityId: community.id, itemId: removed.id });

    const lists = await getProfileLists(db, { userId: m0.id, communityId: community.id });
    expect(lists.done.map((e) => [e.item.title, e.rating])).toEqual([["Watched", 10]]);
    expect(lists.want.map((e) => e.item.title)).toEqual(["Wanted"]);
    const books = await getProfileLists(db, { userId: m0.id, communityId: community.id, category: "book" });
    expect(books.done).toHaveLength(0);
  });

  it("counts active members, shown items and their ratings", async () => {
    const { community, members } = await setup(3);
    const a = await makeItem(db, members[0].id, "A");
    const b = await makeItem(db, members[0].id, "B");
    await setRating(db, members[0].id, { communityId: community.id, itemId: a.id, rating: 5 });
    await setRating(db, members[1].id, { communityId: community.id, itemId: a.id, rating: 5 });
    await setRating(db, members[2].id, { communityId: community.id, itemId: a.id, rating: 5 });
    await setRating(db, members[0].id, { communityId: community.id, itemId: b.id, rating: 5 });
    await markRemoved(db, community.id, members[2].id);
    await removeItemFromCommunity(db, members[0].id, { communityId: community.id, itemId: b.id });

    expect(await getCommunityStats(db, community.id)).toEqual({
      memberCount: 2,
      itemCount: 1,
      ratingCount: 2,
    });
  });
});
