import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { activityLog, comments, communityItems, items } from "@/db/schema";
import { addComment } from "@/server/comments";
import { ForbiddenError, InvalidError, NotFoundError, NotMemberError } from "@/server/errors";
import {
  createItem,
  editRestaurant,
  findItemsInCommunityByExternalIds,
  findRestaurantsByName,
  getItemInCommunity,
  removeItemFromCommunity,
} from "@/server/items";
import { getRecord, setRating } from "@/server/records";
import { activityTypes, addMember, describeDb, makeCommunity, makeUser, setupTestDb } from "./helpers";

const db = setupTestDb();

async function setup() {
  const community = await makeCommunity(db);
  const admin = await makeUser(db, "Admin");
  const anna = await makeUser(db, "Anna");
  const ben = await makeUser(db, "Ben");
  await addMember(db, community.id, admin.id, "admin");
  await addMember(db, community.id, anna.id);
  await addMember(db, community.id, ben.id);
  return { community, admin, anna, ben };
}

const dune = {
  category: "movie" as const,
  source: "tmdb" as const,
  externalId: "movie:693134",
  title: "Dune: Part Two",
  year: 2024,
  creator: "Denis Villeneuve",
};

describeDb("createItem", () => {
  it("creates an item, shows it in the creator's communities and logs it", async () => {
    const { community, anna } = await setup();
    const { item, created } = await createItem(db, anna.id, dune);
    expect(created).toBe(true);
    expect(item).toMatchObject({ title: "Dune: Part Two", year: 2024, createdBy: anna.id });
    expect(await getItemInCommunity(db, item.id, community.id)).toMatchObject({ id: item.id, addedBy: anna.id });

    const [log] = await db.select().from(activityLog).where(eq(activityLog.itemId, item.id));
    expect(log).toMatchObject({ type: "item_added", communityId: community.id, actorId: anna.id });
    expect(log.data).toMatchObject({ created: true });
  });

  it("returns the existing item for the same source and external id", async () => {
    const { anna, ben } = await setup();
    const first = await createItem(db, anna.id, dune);
    const second = await createItem(db, ben.id, { ...dune, title: "Dune 2" });
    expect(second).toMatchObject({ created: false, item: { id: first.item.id, title: "Dune: Part Two" } });
    expect(await db.select().from(items)).toHaveLength(1);
    // A TV show with the same TMDB number is a different item.
    const tv = await createItem(db, anna.id, { ...dune, category: "series", externalId: "tv:693134" });
    expect(tv.created).toBe(true);
  });

  it("finds search results already shown in the community", async () => {
    const { community, admin, anna } = await setup();
    const shown = await createItem(db, anna.id, dune);
    const removed = await createItem(db, anna.id, { ...dune, category: "series", externalId: "tv:1" });
    await removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: removed.item.id });
    const outsider = await makeUser(db, "Outsider");
    await createItem(db, outsider.id, { ...dune, externalId: "movie:2" });

    const found = await findItemsInCommunityByExternalIds(db, community.id, "tmdb", [
      "movie:693134",
      "tv:1",
      "movie:2",
      "movie:3",
    ]);
    expect(found.map((i) => i.id)).toEqual([shown.item.id]);
    expect(await findItemsInCommunityByExternalIds(db, community.id, "openlibrary", ["movie:693134"])).toEqual([]);
    expect(await findItemsInCommunityByExternalIds(db, community.id, "tmdb", [])).toEqual([]);
  });

  it("rejects inconsistent external items and nameless restaurants", async () => {
    const { anna } = await setup();
    await expect(createItem(db, anna.id, { ...dune, externalId: "693134" })).rejects.toThrow(InvalidError);
    await expect(createItem(db, anna.id, { category: "restaurant", title: " " })).rejects.toThrow(
      InvalidError,
    );
  });

  it("brings back an item removed from the community", async () => {
    const { community, admin, anna } = await setup();
    const { item } = await createItem(db, anna.id, dune);
    await removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: item.id });
    expect(await getItemInCommunity(db, item.id, community.id)).toBeNull();
    const again = await createItem(db, anna.id, dune);
    expect(again.created).toBe(false);
    expect(await getItemInCommunity(db, item.id, community.id)).not.toBeNull();
  });
});

describeDb("findRestaurantsByName", () => {
  it("matches names case-insensitively among restaurants shown in the community, exact first", async () => {
    const { community, admin, anna } = await setup();
    const add = async (title: string, by = anna.id) =>
      (await createItem(db, by, { category: "restaurant", title, city: "Amsterdam" })).item;
    const cafe = await add("Café Modern");
    const modernist = await add("Modernist Kitchen");
    await add("Ramen Kingdom");
    const removed = await add("Modern Times");
    await removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: removed.id });
    const outsider = await makeUser(db, "Outsider");
    await add("Modern Elsewhere", outsider.id);
    await createItem(db, anna.id, { ...dune, title: "Modern Movie", externalId: "movie:7" });

    const find = (name: string) => findRestaurantsByName(db, community.id, name);
    expect((await find("modern")).map((r) => r.title)).toEqual(["Café Modern", "Modernist Kitchen"]);
    expect(await find("  CAFÉ MODERN ")).toEqual([{ id: cafe.id, title: "Café Modern", city: "Amsterdam", exact: true }]);
    expect((await find("Modernist kitchen")).map((r) => [r.id, r.exact])).toEqual([[modernist.id, true]]);
    expect((await find("odern")).every((r) => !r.exact)).toBe(true);
    expect(await find("Modern Times")).toEqual([]);
    expect(await find("   ")).toEqual([]);
  });

  it("treats % and _ in the name literally", async () => {
    const { community, anna } = await setup();
    await createItem(db, anna.id, { category: "restaurant", title: "100% Vegan" });
    await createItem(db, anna.id, { category: "restaurant", title: "Bar Basso" });
    const find = (name: string) => findRestaurantsByName(db, community.id, name);
    expect((await find("100%")).map((r) => r.title)).toEqual(["100% Vegan"]);
    expect(await find("%")).toHaveLength(1);
    expect(await find("B_r")).toEqual([]);
  });
});

describeDb("editRestaurant", () => {
  it("lets the creator and admins edit, not other members", async () => {
    const { community, admin, anna, ben } = await setup();
    const { item } = await createItem(db, anna.id, {
      category: "restaurant",
      title: "Café Modern",
      city: "Amsterdam",
    });
    const on = { communityId: community.id, itemId: item.id };

    const edited = await editRestaurant(db, anna.id, on, {
      city: "Amsterdam-Noord",
      mapsUrl: "https://maps.google.com/?q=cafe+modern",
    });
    expect(edited).toMatchObject({ title: "Café Modern", city: "Amsterdam-Noord" });
    await expect(editRestaurant(db, ben.id, on, { title: "Mine now" })).rejects.toThrow(ForbiddenError);
    expect(await editRestaurant(db, admin.id, on, { title: "Modern" })).toMatchObject({ title: "Modern" });
    await expect(editRestaurant(db, anna.id, on, { mapsUrl: "not a url" })).rejects.toThrow(InvalidError);

    const { item: movie } = await createItem(db, anna.id, dune);
    await expect(
      editRestaurant(db, anna.id, { communityId: community.id, itemId: movie.id }, { title: "x" }),
    ).rejects.toThrow(InvalidError);
    expect((await activityTypes(db)).filter((t) => t === "restaurant_edited")).toHaveLength(2);
  });

  it("only edits a restaurant shown in the actor's community, as an active member", async () => {
    const { community, admin, anna } = await setup();
    const { item } = await createItem(db, anna.id, { category: "restaurant", title: "Café Modern" });
    const on = { communityId: community.id, itemId: item.id };

    // An admin of another community where the restaurant isn't shown.
    const other = await makeCommunity(db, "other");
    const otherAdmin = await makeUser(db, "Other admin");
    await addMember(db, other.id, otherAdmin.id, "admin");
    await expect(
      editRestaurant(db, otherAdmin.id, { communityId: other.id, itemId: item.id }, { title: "x" }),
    ).rejects.toThrow(NotFoundError);
    await expect(editRestaurant(db, otherAdmin.id, on, { title: "x" })).rejects.toThrow(NotMemberError);

    await removeItemFromCommunity(db, admin.id, on);
    await expect(editRestaurant(db, anna.id, on, { title: "x" })).rejects.toThrow(NotFoundError);
    await expect(editRestaurant(db, admin.id, on, { title: "x" })).rejects.toThrow(NotFoundError);
  });
});

describeDb("removeItemFromCommunity", () => {
  it("is admin only, keeps records and soft-deletes the community's comments", async () => {
    const { community, admin, anna, ben } = await setup();
    const { item } = await createItem(db, anna.id, dune);
    await setRating(db, ben.id, { communityId: community.id, itemId: item.id, rating: 8 });
    await addComment(db, ben.id, { communityId: community.id, itemId: item.id, body: "Loved it" });

    await expect(
      removeItemFromCommunity(db, anna.id, { communityId: community.id, itemId: item.id }),
    ).rejects.toThrow(ForbiddenError);
    const outsider = await makeUser(db, "Outsider");
    await expect(
      removeItemFromCommunity(db, outsider.id, { communityId: community.id, itemId: item.id }),
    ).rejects.toThrow(NotMemberError);

    await removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: item.id });
    const [ci] = await db.select().from(communityItems).where(eq(communityItems.itemId, item.id));
    expect(ci.removedAt).not.toBeNull();
    const [comment] = await db.select().from(comments).where(eq(comments.itemId, item.id));
    expect(comment.deletedAt).not.toBeNull();
    expect(await getRecord(db, ben.id, item.id)).toMatchObject({ rating: 8 });

    const [log] = await db.select().from(activityLog).where(eq(activityLog.type, "item_removed"));
    expect(log).toMatchObject({ actorId: admin.id, itemId: item.id, data: { commentsDeleted: 1 } });

    await expect(
      removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: item.id }),
    ).rejects.toThrow(NotFoundError);
  });
});
