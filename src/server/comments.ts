import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { type Comment, type Reaction, type RecordStatus, comments, records, users } from "@/db/schema";
import { logActivity } from "./activity";
import { NotFoundError } from "./errors";
import { getItemInCommunity } from "./items";
import { requireMember } from "./memberships";
import {
  type CommentThread,
  assertCanDeleteComment,
  assertCanEditComment,
  buildCommentThreads,
  validateCommentBody,
  validateReplyParent,
} from "./rules";

/** Members only. `parentId` must be a live top-level comment on the same item page. */
export async function addComment(
  db: Db,
  actorId: string,
  input: { communityId: string; itemId: string; body: string; parentId?: string | null },
): Promise<Comment> {
  const body = validateCommentBody(input.body);
  return db.transaction(async (tx) => {
    await requireMember(tx, actorId, input.communityId);
    if (!(await getItemInCommunity(tx, input.itemId, input.communityId))) {
      throw new NotFoundError("Item not found in this community");
    }
    const parentId = input.parentId ?? null;
    if (parentId) {
      const [parent] = await tx.select().from(comments).where(eq(comments.id, parentId));
      validateReplyParent(parent ?? null, input);
    }

    const [comment] = await tx
      .insert(comments)
      .values({ communityId: input.communityId, itemId: input.itemId, userId: actorId, parentId, body })
      .returning();
    await logActivity(tx, {
      actorId,
      type: "comment_added",
      communityId: input.communityId,
      itemId: input.itemId,
      data: { commentId: comment.id, parentId },
    });
    return comment;
  });
}

async function lockComment(db: Db, commentId: string): Promise<Comment> {
  const [comment] = await db.select().from(comments).where(eq(comments.id, commentId)).for("update");
  if (!comment) throw new NotFoundError("Comment not found");
  return comment;
}

/** Only the author (still a member) can edit. */
export async function editComment(
  db: Db,
  actorId: string,
  input: { commentId: string; body: string },
): Promise<Comment> {
  const body = validateCommentBody(input.body);
  return db.transaction(async (tx) => {
    const comment = await lockComment(tx, input.commentId);
    await requireMember(tx, actorId, comment.communityId);
    assertCanEditComment(actorId, comment);

    const [updated] = await tx
      .update(comments)
      .set({ body, editedAt: sql`now()` })
      .where(eq(comments.id, comment.id))
      .returning();
    await logActivity(tx, {
      actorId,
      type: "comment_edited",
      communityId: comment.communityId,
      itemId: comment.itemId,
      data: { commentId: comment.id },
    });
    return updated;
  });
}

/** The author or a community admin. Soft delete: replies stay visible. */
export async function deleteComment(db: Db, actorId: string, input: { commentId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const comment = await lockComment(tx, input.commentId);
    const membership = await requireMember(tx, actorId, comment.communityId);
    assertCanDeleteComment(actorId, comment, membership.role === "admin");

    await tx.update(comments).set({ deletedAt: sql`now()` }).where(eq(comments.id, comment.id));
    await logActivity(tx, {
      actorId,
      type: "comment_deleted",
      communityId: comment.communityId,
      itemId: comment.itemId,
      data: { commentId: comment.id, byAdmin: comment.userId !== actorId },
    });
  });
}

export type CommentAuthor = {
  id: string;
  name: string;
  image: string | null;
  /** The author's record of the item, for the badge next to their name. */
  record: { status: RecordStatus; reaction: Reaction | null; rating: number | null } | null;
};

/** The item page's threads, oldest first; see buildCommentThreads for deleted comments. */
export async function listComments(
  db: Db,
  input: { communityId: string; itemId: string },
): Promise<CommentThread<CommentAuthor>[]> {
  const rows = await db
    .select({
      comment: comments,
      user: { id: users.id, name: users.name, image: users.image },
      record: { status: records.status, reaction: records.reaction, rating: records.rating },
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.userId))
    .leftJoin(records, and(eq(records.userId, comments.userId), eq(records.itemId, comments.itemId)))
    .where(and(eq(comments.communityId, input.communityId), eq(comments.itemId, input.itemId)))
    .orderBy(asc(comments.createdAt), asc(comments.id));

  return buildCommentThreads(
    rows.map(({ comment, user, record }) => ({
      ...comment,
      author: { ...user, record: record?.status ? record : null },
    })),
  );
}
