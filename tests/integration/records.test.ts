import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { activityLog, communityItems, records } from "@/db/schema";
import { InvalidError, NotFoundError } from "@/server/errors";
import { removeItemFromCommunity } from "@/server/items";
import { clearRecord, getRecord, setRating, setReaction, setStatus } from "@/server/records";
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
    const { ben, item } = await setup();
    await setReaction(db, ben.id, { itemId: item.id, reaction: "like" });
    expect(await getRecord(db, ben.id, item.id)).toMatchObject({ status: "done", reaction: "like" });

    const cleo = await makeUser(db, "Cleo");
    await setRating(db, cleo.id, { itemId: item.id, rating: 9 });
    expect(await getRecord(db, cleo.id, item.id)).toMatchObject({ status: "done", rating: 9 });
  });

  it("a reaction on a want record makes it done", async () => {
    const { ben, item } = await setup();
    await setStatus(db, ben.id, { itemId: item.id, status: "want" });
    const record = await setReaction(db, ben.id, { itemId: item.id, reaction: "dislike" });
    expect(record).toMatchObject({ status: "done", reaction: "dislike" });
  });

  it("switching to want clears reaction and rating", async () => {
    const { ben, item } = await setup();
    await setReaction(db, ben.id, { itemId: item.id, reaction: "like" });
    await setRating(db, ben.id, { itemId: item.id, rating: 7 });
    const record = await setStatus(db, ben.id, { itemId: item.id, status: "want" });
    expect(record).toMatchObject({ status: "want", reaction: null, rating: null });
  });

  it("clearing deletes the record", async () => {
    const { ben, item } = await setup();
    await setRating(db, ben.id, { itemId: item.id, rating: 4 });
    await clearRecord(db, ben.id, { itemId: item.id });
    expect(await getRecord(db, ben.id, item.id)).toBeNull();
    await clearRecord(db, ben.id, { itemId: item.id }); // no-op
  });

  it("rejects invalid ratings and unknown items", async () => {
    const { ben, item } = await setup();
    await expect(setRating(db, ben.id, { itemId: item.id, rating: 0 })).rejects.toThrow(InvalidError);
    await expect(setRating(db, ben.id, { itemId: item.id, rating: 3.5 })).rejects.toThrow(InvalidError);
    await expect(
      setStatus(db, ben.id, { itemId: "00000000-0000-0000-0000-000000000000", status: "done" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("writes one activity row per change and none for no-ops", async () => {
    const { ben, item } = await setup();
    const before = (await activityTypes(db)).length;
    await setStatus(db, ben.id, { itemId: item.id, status: "want" });
    await setStatus(db, ben.id, { itemId: item.id, status: "want" });
    await setReaction(db, ben.id, { itemId: item.id, reaction: "like" });
    await setRating(db, ben.id, { itemId: item.id, rating: 8 });
    await clearRecord(db, ben.id, { itemId: item.id });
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

describeDb("community items", () => {
  it("an item appears in every community the recorder is an active member of", async () => {
    const { community, ben } = await setup();
    const other = await makeCommunity(db, "other");
    const left = await makeCommunity(db, "left");
    await addMember(db, other.id, ben.id);
    await addMember(db, left.id, ben.id);
    await markRemoved(db, left.id, ben.id);
    const outsider = await makeUser(db, "Outsider");
    const item = await makeItem(db, outsider.id, "Shogun", "series");

    await setStatus(db, ben.id, { itemId: item.id, status: "want" });
    const rows = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(rows.map((r) => r.communityId).sort()).toEqual([community.id, other.id].sort());
    expect(rows.every((r) => r.addedBy === ben.id)).toBe(true);
  });

  it("keeps first_seen_at on later records and resets it when a removed item comes back", async () => {
    const { community, anna, ben, item } = await setup();
    const [first] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(first.addedBy).toBe(anna.id);

    await setStatus(db, ben.id, { itemId: item.id, status: "done" });
    const [unchanged] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(unchanged.firstSeenAt).toEqual(first.firstSeenAt);

    await removeItemFromCommunity(db, anna.id, { communityId: community.id, itemId: item.id });
    const [removed] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(removed.removedAt).not.toBeNull();

    await setReaction(db, ben.id, { itemId: item.id, reaction: "like" });
    const [back] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(back.removedAt).toBeNull();
    expect(back.addedBy).toBe(ben.id);
    expect(back.firstSeenAt.getTime()).toBeGreaterThan(first.firstSeenAt.getTime());
    expect((await activityTypes(db)).slice(-2)).toEqual(["record_reaction", "item_added"]);
  });
});

describeDb("concurrent changes", () => {
  it("parallel first changes to a fresh item all succeed and leave one record", async () => {
    const { anna, ben } = await setup();
    // The race needs the calls to overlap, which one round doesn't always manage.
    for (let round = 0; round < 10; round++) {
      const item = await makeItem(db, anna.id, `Fresh ${round}`);
      const results = await Promise.allSettled([
        setStatus(db, ben.id, { itemId: item.id, status: "want" }),
        setStatus(db, ben.id, { itemId: item.id, status: "done" }),
        setStatus(db, ben.id, { itemId: item.id, status: "want" }),
      ]);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      expect(await db.select().from(records).where(eq(records.itemId, item.id))).toHaveLength(1);
    }
  });
});
