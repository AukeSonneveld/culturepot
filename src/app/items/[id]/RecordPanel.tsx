import { changeRecord } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import ui from "@/components/ui.module.css";
import type { Category } from "@/db/schema";
import { getCategory } from "@/lib/categories";
import { type RecordSummary, ratingText, starsAriaLabel } from "@/lib/format";
import styles from "./item.module.css";

/**
 * The viewer's status, reaction and rating. One form; each button submits its own
 * `op`. The server toggles (pressing the current
 * like or rating clears it).
 */
export function RecordPanel({
  itemId,
  category,
  record,
}: {
  itemId: string;
  category: Category;
  record: RecordSummary | null;
}) {
  const config = getCategory(category);
  const rating = record?.rating ?? null;
  return (
    <section aria-labelledby="you-title" className={styles.panel}>
      <h2 id="you-title" className={styles.panelTitle}>
        You
      </h2>
      <ActionForm action={changeRecord} className={styles.panelForm}>
        <input type="hidden" name="itemId" value={itemId} />
        <div className={styles.segmented} role="group" aria-label="Status">
          <button type="submit" name="op" value="want" aria-pressed={record?.status === "want"}>
            {config.wantLabel}
          </button>
          <button type="submit" name="op" value="done" aria-pressed={record?.status === "done"}>
            {config.doneLabel}
          </button>
        </div>
        <div className={styles.reactions} role="group" aria-label="Reaction">
          <button type="submit" name="op" value="like" aria-pressed={record?.reaction === "like"}>
            Like
          </button>
          <button type="submit" name="op" value="dislike" aria-pressed={record?.reaction === "dislike"}>
            Dislike
          </button>
        </div>
        <div className={styles.ratingBlock}>
          <div className={styles.ratingHead}>
            <span id="rating-label">Your rating (optional)</span>
            <b>{ratingText(rating)}</b>
          </div>
          <div className={styles.stars} role="group" aria-labelledby="rating-label">
            {[1, 2, 3, 4, 5].map((star) => {
              const full = star * 2;
              const half = full - 1;
              const paint =
                rating !== null && rating >= full ? styles.full : rating === half ? styles.half : styles.emptyStar;
              return (
                <span key={star} className={styles.star}>
                  <span aria-hidden="true" className={`${styles.starGlyph} ${paint}`}>
                    ★
                  </span>
                  {[half, full].map((value) => (
                    <button
                      key={value}
                      type="submit"
                      name="op"
                      value={`rate:${value}`}
                      aria-label={starsAriaLabel(value)}
                      aria-pressed={rating === value}
                      className={value === half ? styles.starLeft : styles.starRight}
                    />
                  ))}
                </span>
              );
            })}
          </div>
        </div>
        {record && (
          <button type="submit" name="op" value="clear" className={`${ui.btnLink} ${styles.clear}`}>
            Clear my record
          </button>
        )}
      </ActionForm>
      <p className={styles.panelNote}>Your status, like and rating show in every community you&apos;re in.</p>
    </section>
  );
}
