import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { activityLog } from "@/db/schema";
import { addComment, deleteComment, editComment, listComments } from "@/server/comments";
import { ForbiddenError, InvalidError, NotFoundError, NotMemberError } from "@/server/errors";
import { removeItemFromCommunity } from "@/server/items";
import { setRating, setReaction } from "@/server/records";
import { addMember, describeDb, makeCommunity, makeItem, makeUser, markRemoved, setupTestDb } from "./helpers";

const db = setupTestDb();

async function setup() {
  const community = await makeCommunity(db);
  const admin = await makeUser(db, "Admin");
  const anna = await makeUser(db, "Anna");
  const ben = await makeUser(db, "Ben");
  await addMember(db, community.id, admin.id, "admin");
  await addMember(db, community.id, anna.id);
  await addMember(db, community.id, ben.id);
  const item = await makeItem(db, anna.id, "The Bear", "series");
  const on = { communityId: community.id, itemId: item.id };
  return { community, admin, anna, ben, item, on };
}

describeDb("comments", () => {
  it("only members can comment, on items shown in the community", async () => {
    const { community, admin, item, on } = await setup();
    const outsider = await makeUser(db, "Outsider");
    await expect(addComment(db, outsider.id, { ...on, body: "hi" })).rejects.toThrow(NotMemberError);

    const other = await makeItem(db, outsider.id, "Not here");
    await expect(
      addComment(db, admin.id, { communityId: community.id, itemId: other.id, body: "hi" }),
    ).rejects.toThrow(NotFoundError);

    await removeItemFromCommunity(db, admin.id, { communityId: community.id, itemId: item.id });
    await expect(addComment(db, admin.id, { ...on, body: "hi" })).rejects.toThrow(NotFoundError);
  });

  it("allows one level of replies", async () => {
    const { anna, ben, on } = await setup();
    const top = await addComment(db, anna.id, { ...on, body: "Top" });
    const reply = await addComment(db, ben.id, { ...on, body: "Reply", parentId: top.id });
    expect(reply.parentId).toBe(top.id);
    await expect(addComment(db, anna.id, { ...on, body: "Deeper", parentId: reply.id })).rejects.toThrow(
      InvalidError,
    );
  });

  it("only the author edits; the author or an admin deletes", async () => {
    const { admin, anna, ben, on } = await setup();
    const comment = await addComment(db, anna.id, { ...on, body: "Original" });

    await expect(editComment(db, ben.id, { commentId: comment.id, body: "Hacked" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(editComment(db, admin.id, { commentId: comment.id, body: "Hacked" })).rejects.toThrow(
      ForbiddenError,
    );
    const edited = await editComment(db, anna.id, { commentId: comment.id, body: "Edited" });
    expect(edited).toMatchObject({ body: "Edited" });
    expect(edited.editedAt).not.toBeNull();

    await expect(deleteComment(db, ben.id, { commentId: comment.id })).rejects.toThrow(ForbiddenError);
    await deleteComment(db, admin.id, { commentId: comment.id });
    await expect(deleteComment(db, anna.id, { commentId: comment.id })).rejects.toThrow(NotFoundError);

    const own = await addComment(db, ben.id, { ...on, body: "Mine" });
    await deleteComment(db, ben.id, { commentId: own.id });
  });

  it("a removed member can no longer edit or delete", async () => {
    const { community, anna, on } = await setup();
    const comment = await addComment(db, anna.id, { ...on, body: "Before" });
    await markRemoved(db, community.id, anna.id);
    await expect(editComment(db, anna.id, { commentId: comment.id, body: "After" })).rejects.toThrow(
      NotMemberError,
    );
    // Their comments stay visible.
    expect((await listComments(db, on)).map((t) => t.body)).toEqual(["Before"]);
  });

  it("lists threads with [deleted] placeholders and the author's record", async () => {
    const { anna, ben, item, on } = await setup();
    await setReaction(db, anna.id, { itemId: item.id, reaction: "like" });
    await setRating(db, anna.id, { itemId: item.id, rating: 9 });

    const first = await addComment(db, anna.id, { ...on, body: "First" });
    await addComment(db, ben.id, { ...on, body: "Reply to first", parentId: first.id });
    const lonely = await addComment(db, ben.id, { ...on, body: "Lonely" });
    const third = await addComment(db, ben.id, { ...on, body: "Third" });
    const deletedReply = await addComment(db, anna.id, { ...on, body: "Gone reply", parentId: third.id });
    await deleteComment(db, anna.id, { commentId: first.id });
    await deleteComment(db, ben.id, { commentId: lonely.id });
    await deleteComment(db, anna.id, { commentId: deletedReply.id });

    const threads = await listComments(db, on);
    expect(threads.map((t) => t.body)).toEqual(["[deleted]", "Third"]);
    expect(threads[0]).toMatchObject({ deleted: true, author: null });
    expect(threads[0].replies.map((r) => r.body)).toEqual(["Reply to first"]);
    expect(threads[0].replies[0].author).toMatchObject({ name: "Ben", record: null });
    expect(threads[1].replies).toEqual([]);

    const annaComment = await addComment(db, anna.id, { ...on, body: "Badge" });
    const badge = (await listComments(db, on)).find((t) => t.id === annaComment.id);
    expect(badge?.author).toMatchObject({
      name: "Anna",
      record: { status: "done", reaction: "like", rating: 9 },
    });
  });

  it("writes activity for add, edit and delete", async () => {
    const { anna, on } = await setup();
    const comment = await addComment(db, anna.id, { ...on, body: "Hi" });
    await editComment(db, anna.id, { commentId: comment.id, body: "Hello" });
    await deleteComment(db, anna.id, { commentId: comment.id });
    const rows = await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.actorId, anna.id))
      .orderBy(activityLog.id);
    const commentRows = rows.filter((r) => r.type.startsWith("comment_"));
    expect(commentRows.map((r) => r.type)).toEqual(["comment_added", "comment_edited", "comment_deleted"]);
    expect(commentRows.every((r) => r.data.commentId === comment.id && r.communityId === on.communityId)).toBe(
      true,
    );
  });
});
