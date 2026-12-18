import Link from "next/link";
import { addCommentAction, deleteCommentAction, editCommentAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Avatar } from "@/components/Avatar";
import ui from "@/components/ui.module.css";
import type { Category } from "@/db/schema";
import { pluralize, recordLabel, timeAgo } from "@/lib/format";
import type { CommentAuthor } from "@/server/comments";
import type { CommentThread, CommentView } from "@/server/rules";
import type { Viewer } from "@/server/viewer";
import styles from "./item.module.css";

type Props = {
  viewer: Viewer;
  itemId: string;
  category: Category;
  threads: CommentThread<CommentAuthor>[];
};

export function Comments({ viewer, itemId, category, threads }: Props) {
  const count = threads.reduce((n, t) => n + (t.deleted ? 0 : 1) + t.replies.length, 0);
  return (
    <section aria-labelledby="comments-title" className={styles.comments}>
      <h2 id="comments-title" className={styles.commentsTitle}>
        {pluralize(count, "comment")} in {viewer.community.name}
      </h2>
      <ActionForm action={addCommentAction} className={styles.newComment}>
        <input type="hidden" name="itemId" value={itemId} />
        <label htmlFor="new-comment" className={ui.srOnly}>
          Write a comment
        </label>
        <textarea id="new-comment" name="body" rows={2} placeholder="What did you think?" required maxLength={5000} />
        <button type="submit" className={ui.btnDark}>
          Post
        </button>
      </ActionForm>

      {threads.map((thread) => (
        <article key={thread.id} className={styles.thread}>
          <Comment comment={thread} viewer={viewer} itemId={itemId} category={category} />
          {thread.replies.length > 0 && (
            <div className={styles.replies}>
              {thread.replies.map((reply) => (
                <Comment key={reply.id} comment={reply} viewer={viewer} itemId={itemId} category={category} />
              ))}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}

function Comment({
  comment,
  viewer,
  itemId,
  category,
}: {
  comment: CommentView<CommentAuthor>;
  viewer: Viewer;
  itemId: string;
  category: Category;
}) {
  const isReply = comment.parentId !== null;
  const author = comment.author;
  if (comment.deleted || !author) {
    return <p className={styles.deleted}>[deleted]</p>;
  }
  const own = author.id === viewer.user.id;
  return (
    <div className={isReply ? styles.reply : styles.comment}>
      <div className={styles.commentHead}>
        {!isReply && <Avatar name={author.name} id={author.id} size={32} />}
        <Link href={`/people/${author.id}`} className={styles.author}>
          {author.name}
        </Link>
        {author.record && (
          <span className={styles.badge}>{recordLabel(category, author.record, { lowercase: true })}</span>
        )}
        <span className={styles.when}>
          <time dateTime={comment.createdAt.toISOString()}>{timeAgo(comment.createdAt)}</time>
          {comment.editedAt && " · edited"}
        </span>
      </div>
      <p className={styles.commentBody}>{comment.body}</p>
      <div className={styles.commentActions}>
        {!isReply && (
          <details className={ui.disclosure}>
            <summary className={ui.btnLink}>Reply</summary>
            <ActionForm action={addCommentAction} className={styles.inlineForm} closeDetailsOnSuccess>
              <input type="hidden" name="itemId" value={itemId} />
              <input type="hidden" name="parentId" value={comment.id} />
              <label className={ui.srOnly} htmlFor={`reply-${comment.id}`}>
                Reply to {author.name}
              </label>
              <textarea
                id={`reply-${comment.id}`}
                name="body"
                rows={2}
                className={ui.textarea}
                placeholder={`Reply to ${author.name}`}
                required
                maxLength={5000}
              />
              <button type="submit" className={ui.btnDark}>
                Reply
              </button>
            </ActionForm>
          </details>
        )}
        {own && (
          <details className={ui.disclosure}>
            <summary className={ui.btnLink}>Edit</summary>
            <ActionForm action={editCommentAction} className={styles.inlineForm} closeDetailsOnSuccess>
              <input type="hidden" name="commentId" value={comment.id} />
              <label className={ui.srOnly} htmlFor={`edit-${comment.id}`}>
                Edit your comment
              </label>
              <textarea
                id={`edit-${comment.id}`}
                name="body"
                rows={3}
                className={ui.textarea}
                defaultValue={comment.body}
                required
                maxLength={5000}
              />
              <button type="submit" className={ui.btnDark}>
                Save
              </button>
            </ActionForm>
          </details>
        )}
        {(own || viewer.isAdmin) && (
          <details className={ui.disclosure}>
            <summary className={`${ui.btnLink} ${ui.danger}`}>Delete</summary>
            <ActionForm action={deleteCommentAction} className={ui.confirmBox}>
              <input type="hidden" name="commentId" value={comment.id} />
              <span>{own ? "Delete your comment?" : `Delete ${author.name}'s comment (as admin)?`}</span>
              <button type="submit" className={ui.btnDark}>
                Yes, delete
              </button>
            </ActionForm>
          </details>
        )}
      </div>
    </div>
  );
}
