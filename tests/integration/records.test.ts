import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { activityLog, communityItems, items, records } from "@/db/schema";
import { InvalidError, NotFoundError, NotMemberError } from "@/server/errors";
import { removeItemFromCommunity } from "@/server/items";
import {
  addItem,
  clearRecord,
  getRecord,
  setRating,
  setReaction,
  setStatus,
  setWantIfNoRecord,
  toggleRating,
  toggleReaction,
} from "@/server/records";
import {
  activityTypes,
  addMember,
  describeDb,
  makeCommunity,
  makeItem,
  makeUser,
  markRemoved,
  setupTestDb,
} from "./helpers";

const db = setupTestDb();

async function setup() {
  const community = await makeCommunity(db);
  const anna = await makeUser(db, "Anna");
  const ben = await makeUser(db, "Ben");
  await addMember(db, community.id, anna.id, "admin");
  await addMember(db, community.id, ben.id);
  const item = await makeItem(db, anna.id, "Dune: Part Two");
  return { community, anna, ben, item };
}

describeDb("records", () => {
  it("a reaction or rating creates the record as done", async () => {
    const { community, ben, item } = await setup();
    await setReaction(db, ben.id, { communityId: community.id, itemId: item.id, reaction: "like" });
    expect(await getRecord(db, ben.id, item.id)).toMatchObject({ status: "done", reaction: "like" });

    const cleo = await makeUser(db, "Cleo");
    await addMember(db, community.id, cleo.id);
    await setRating(db, cleo.id, { communityId: community.id, itemId: item.id, rating: 9 });
    expect(await getRecord(db, cleo.id, item.id)).toMatchObject({ status: "done", rating: 9 });
  });

  it("a reaction on a want record makes it done", async () => {
    const { community, ben, item } = await setup();
    await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
    const record = await setReaction(db, ben.id, { communityId: community.id, itemId: item.id, reaction: "dislike" });
    expect(record).toMatchObject({ status: "done", reaction: "dislike" });
  });

  it("switching to want clears reaction and rating", async () => {
    const { community, ben, item } = await setup();
    await setReaction(db, ben.id, { communityId: community.id, itemId: item.id, reaction: "like" });
    await setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 7 });
    const record = await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
    expect(record).toMatchObject({ status: "want", reaction: null, rating: null });
  });

  it("clearing deletes the record", async () => {
    const { community, ben, item } = await setup();
    await setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 4 });
    await clearRecord(db, ben.id, { communityId: community.id, itemId: item.id });
    expect(await getRecord(db, ben.id, item.id)).toBeNull();
    await clearRecord(db, ben.id, { communityId: community.id, itemId: item.id }); // no-op
  });

  it("rejects invalid ratings and unknown items", async () => {
    const { community, ben, item } = await setup();
    await expect(setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 0 })).rejects.toThrow(InvalidError);
    await expect(setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 3.5 })).rejects.toThrow(InvalidError);
    await expect(
      setStatus(db, ben.id, { communityId: community.id, itemId: "00000000-0000-0000-0000-000000000000", status: "done" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("writes one activity row per change and none for no-ops", async () => {
    const { community, ben, item } = await setup();
    const before = (await activityTypes(db)).length;
    await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
    await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
    await setReaction(db, ben.id, { communityId: community.id, itemId: item.id, reaction: "like" });
    await setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 8 });
    await clearRecord(db, ben.id, { communityId: community.id, itemId: item.id });
    expect((await activityTypes(db)).slice(before)).toEqual([
      "record_status",
      "record_reaction",
      "record_rating",
      "record_cleared",
    ]);

    const [row] = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.type, "record_reaction"), eq(activityLog.actorId, ben.id)));
    expect(row.data).toEqual({
      before: { status: "want", reaction: null, rating: null },
      after: { status: "done", reaction: "like", rating: null },
    });
  });
});

describeDb("quick want and toggles", () => {
  it("quick want creates a want record but never changes an existing one", async () => {
    const { community, ben, item } = await setup();
    const on = { communityId: community.id, itemId: item.id };
    expect(await setWantIfNoRecord(db, ben.id, on)).toMatchObject({ status: "want" });

    await setRating(db, ben.id, { ...on, rating: 8 });
    const before = (await activityTypes(db)).length;
    expect(await setWantIfNoRecord(db, ben.id, on)).toMatchObject({ status: "done", rating: 8 });
    expect((await activityTypes(db)).length).toBe(before);
  });

  it("pressing the current like or rating clears it; another value replaces it", async () => {
    const { community, ben, item } = await setup();
    const on = { communityId: community.id, itemId: item.id };
    expect(await toggleReaction(db, ben.id, { ...on, reaction: "like" })).toMatchObject({ reaction: "like" });
    expect(await toggleReaction(db, ben.id, { ...on, reaction: "dislike" })).toMatchObject({ reaction: "dislike" });
    expect(await toggleReaction(db, ben.id, { ...on, reaction: "dislike" })).toMatchObject({ reaction: null });

    expect(await toggleRating(db, ben.id, { ...on, rating: 6 })).toMatchObject({ rating: 6 });
    expect(await toggleRating(db, ben.id, { ...on, rating: 9 })).toMatchObject({ rating: 9 });
    expect(await toggleRating(db, ben.id, { ...on, rating: 9 })).toMatchObject({ status: "done", rating: null });
    await expect(toggleRating(db, ben.id, { ...on, rating: Number.NaN })).rejects.toThrow(InvalidError);
  });

  it("parallel presses see each other's result", async () => {
    const { community, anna, ben } = await setup();
    // The race needs the calls to overlap, which one round doesn't always manage.
    for (let round = 0; round < 10; round++) {
      const item = await makeItem(db, anna.id, `Toggled ${round}`);
      const on = { communityId: community.id, itemId: item.id };
      // Two presses of like: on, then off, whichever runs first.
      await Promise.all([
        toggleReaction(db, ben.id, { ...on, reaction: "like" }),
        toggleReaction(db, ben.id, { ...on, reaction: "like" }),
      ]);
      expect(await getRecord(db, ben.id, item.id)).toMatchObject({ reaction: null });

      // A quick want racing a rating never turns the rated record back into want.
      const fresh = await makeItem(db, anna.id, `Rated ${round}`);
      const onFresh = { communityId: community.id, itemId: fresh.id };
      await Promise.all([setRating(db, ben.id, { ...onFresh, rating: 7 }), setWantIfNoRecord(db, ben.id, onFresh)]);
      expect(await getRecord(db, ben.id, fresh.id)).toMatchObject({ status: "done", rating: 7 });
    }
  });
});

describeDb("community items", () => {
  it("an item appears in every community the recorder is an active member of", async () => {
    const { community, anna, ben, item } = await setup();
    const other = await makeCommunity(db, "other");
    const left = await makeCommunity(db, "left");
    await addMember(db, other.id, ben.id);
    await addMember(db, left.id, ben.id);
    await markRemoved(db, left.id, ben.id);

    await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
    const rows = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(rows.map((r) => r.communityId).sort()).toEqual([community.id, other.id].sort());
    expect(rows.find((r) => r.communityId === community.id)?.addedBy).toBe(anna.id);
    expect(rows.find((r) => r.communityId === other.id)?.addedBy).toBe(ben.id);
  });

  it("keeps first_seen_at on later records", async () => {
    const { community, anna, ben, item } = await setup();
    const [first] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(first.addedBy).toBe(anna.id);

    await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "done" });
    const [unchanged] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(unchanged.firstSeenAt).toEqual(first.firstSeenAt);
  });
});

describeDb("community scoping", () => {
  it("a member can't record an item removed from or absent in their community", async () => {
    const { community, anna, ben, item } = await setup();
    await setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 8 });
    await removeItemFromCommunity(db, anna.id, { communityId: community.id, itemId: item.id });
    const on = { communityId: community.id, itemId: item.id };
    await expect(setStatus(db, ben.id, { ...on, status: "want" })).rejects.toThrow(NotFoundError);
    await expect(setReaction(db, ben.id, { ...on, reaction: "like" })).rejects.toThrow(NotFoundError);
    await expect(setRating(db, ben.id, { ...on, rating: 2 })).rejects.toThrow(NotFoundError);
    await expect(clearRecord(db, ben.id, on)).rejects.toThrow(NotFoundError);
    expect(await getRecord(db, ben.id, item.id)).toMatchObject({ rating: 8 });

    const outsider = await makeUser(db, "Outsider");
    const elsewhere = await makeCommunity(db, "elsewhere");
    await addMember(db, elsewhere.id, outsider.id);
    const absent = await makeItem(db, outsider.id, "Only elsewhere");
    await expect(
      setStatus(db, ben.id, { communityId: community.id, itemId: absent.id, status: "want" }),
    ).rejects.toThrow(NotFoundError);
    expect(await getRecord(db, ben.id, absent.id)).toBeNull();
  });

  it("only active members of the community can record", async () => {
    const { community, ben, item } = await setup();
    const outsider = await makeUser(db, "Outsider");
    const on = { communityId: community.id, itemId: item.id };
    await expect(setStatus(db, outsider.id, { ...on, status: "want" })).rejects.toThrow(NotMemberError);
    await markRemoved(db, community.id, ben.id);
    await expect(setReaction(db, ben.id, { ...on, reaction: "like" })).rejects.toThrow(NotMemberError);
    expect(await getRecord(db, ben.id, item.id)).toBeNull();
  });
});

describeDb("concurrent changes", () => {
  it("parallel first changes to a fresh item all succeed and leave one record", async () => {
    const { community, anna, ben } = await setup();
    // The race needs the calls to overlap, which one round doesn't always manage.
    for (let round = 0; round < 10; round++) {
      const item = await makeItem(db, anna.id, `Fresh ${round}`);
      const results = await Promise.allSettled([
        setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" }),
        setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "done" }),
        setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" }),
      ]);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      expect(await db.select().from(records).where(eq(records.itemId, item.id))).toHaveLength(1);
    }
  });
});

describeDb("addItem", () => {
  const book = { category: "book" as const, source: "openlibrary" as const, externalId: "OL1W", title: "Klara" };

  it("adds the item with the actor's status", async () => {
    const { community, ben } = await setup();
    const { item, created } = await addItem(db, ben.id, { communityId: community.id, item: book, status: "want" });
    expect(created).toBe(true);
    expect(await getRecord(db, ben.id, item.id)).toMatchObject({ status: "want" });
  });

  it("adds nothing when the status can't be set", async () => {
    const { community } = await setup();
    const outsider = await makeUser(db, "Outsider");
    const activityBefore = await activityTypes(db);
    await expect(
      addItem(db, outsider.id, { communityId: community.id, item: book, status: "done" }),
    ).rejects.toThrow(NotMemberError);
    expect(await db.select().from(items).where(eq(items.externalId, "OL1W"))).toEqual([]);
    expect(await activityTypes(db)).toEqual(activityBefore);
  });

  it("a non-member can't add, even without a status", async () => {
    const { community, ben } = await setup();
    const outsider = await makeUser(db, "Outsider");
    const activityBefore = await activityTypes(db);
    await expect(addItem(db, outsider.id, { communityId: community.id, item: book })).rejects.toThrow(NotMemberError);
    await markRemoved(db, community.id, ben.id);
    await expect(addItem(db, ben.id, { communityId: community.id, item: book })).rejects.toThrow(NotMemberError);
    expect(await db.select().from(items).where(eq(items.externalId, "OL1W"))).toEqual([]);
    expect(await activityTypes(db)).toEqual(activityBefore);
  });

  it("doesn't deadlock with a record change on the same item", async () => {
    const { community, anna, ben } = await setup();
    // The deadlock needs the calls to overlap, which one round doesn't always manage.
    for (let round = 0; round < 10; round++) {
      const item = await makeItem(db, anna.id, `Shared ${round}`, "book");
      await setStatus(db, ben.id, { communityId: community.id, itemId: item.id, status: "want" });
      const again = { ...book, externalId: item.externalId!, title: item.title };
      const results = await Promise.allSettled([
        addItem(db, ben.id, { communityId: community.id, item: again, status: "done" }),
        setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 8 }),
      ]);
      expect(results.map((r) => (r.status === "rejected" ? String(r.reason) : r.status))).toEqual([
        "fulfilled",
        "fulfilled",
      ]);
    }
  });
});
