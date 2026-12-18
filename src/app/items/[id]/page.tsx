import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { editRestaurantAction, removeItemAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Header } from "@/components/Header";
import { Poster } from "@/components/Poster";
import ui from "@/components/ui.module.css";
import { getDb } from "@/db";
import { getCategory } from "@/lib/categories";
import { formatAverage, pluralize, starGlyphs, timeAgo } from "@/lib/format";
import { listComments } from "@/server/comments";
import { getItemInCommunity } from "@/server/items";
import { type PersonRef, getItemCommunityStats } from "@/server/ranking";
import { getUserById } from "@/server/users";
import { isUuid } from "@/server/rules";
import { getViewer } from "@/server/viewer";
import { Comments } from "./Comments";
import { RecordPanel } from "./RecordPanel";
import styles from "./item.module.css";


async function loadItem(id: string) {
  const viewer = await getViewer();
  if (!isUuid(id)) notFound();
  const item = await getItemInCommunity(getDb(), id, viewer.community.id);
  if (!item) notFound();
  return { viewer, item };
}

export async function generateMetadata({ params }: PageProps<"/items/[id]">): Promise<Metadata> {
  const { item } = await loadItem((await params).id);
  return { title: item.title };
}

export default async function ItemPage({ params }: PageProps<"/items/[id]">) {
  const { viewer, item } = await loadItem((await params).id);
  const db = getDb();
  const [stats, threads, addedBy] = await Promise.all([
    getItemCommunityStats(db, { itemId: item.id, communityId: viewer.community.id, viewerId: viewer.user.id }),
    listComments(db, { communityId: viewer.community.id, itemId: item.id }),
    getUserById(db, item.addedBy),
  ]);
  const category = getCategory(item.category);
  const avg = formatAverage(stats.avgRating);
  const canEditRestaurant = item.category === "restaurant" && (item.createdBy === viewer.user.id || viewer.isAdmin);
  const details = [
    item.year,
    item.creator,
    item.category === "restaurant" ? item.city : null,
    category.noun,
  ].filter(Boolean);

  return (
    <>
      <Header viewer={viewer} active={item.category} />
      <main className={styles.main}>
        <Link href={`/${category.slug}`} className={styles.back}>
          ← {category.label} in {viewer.community.name}
        </Link>

        <div className={styles.top}>
          <Poster title={item.title} src={item.posterUrl} variant="item" />

          <div className={styles.info}>
            <h1 className={styles.title}>{item.title}</h1>
            <p className={styles.details}>{details.join(" · ")}</p>
            {item.mapsUrl && (
              <p className={styles.details}>
                <a href={item.mapsUrl} target="_blank" rel="noopener noreferrer" className={styles.mapsLink}>
                  Open in Google Maps ↗
                </a>
              </p>
            )}
            {item.description && <p className={styles.description}>{item.description}</p>}
            <p className={styles.added}>
              Added by {addedBy ? <Link href={`/people/${addedBy.id}`}>{addedBy.name}</Link> : "someone"} ·{" "}
              {timeAgo(item.firstSeenAt)}
            </p>

            <div className={styles.stats}>
              <StatCard
                big={avg ? `★ ${avg}` : "★ –"}
                label={`${pluralize(stats.ratingCount, "rating")}`}
                people={stats.ratedBy.map((p) => ({ ...p, note: starGlyphs(p.rating) }))}
              />
              <StatCard
                big={
                  <>
                    {stats.likes} <span className={styles.statSub}>/ {stats.dislikes}</span>
                  </>
                }
                label="likes / dislikes"
                people={[
                  ...stats.likedBy.map((p) => ({ ...p, note: "liked" })),
                  ...stats.dislikedBy.map((p) => ({ ...p, note: "disliked" })),
                ]}
              />
              <StatCard
                big={String(stats.wantCount)}
                label={category.wantLabel.toLowerCase()}
                people={stats.wants}
              />
            </div>
          </div>

          <RecordPanel itemId={item.id} category={item.category} record={stats.viewer} />
        </div>

        {(canEditRestaurant || viewer.isAdmin) && (
          <div className={styles.manage}>
            {canEditRestaurant && (
              <details className={`${ui.disclosure} ${styles.manageBox}`}>
                <summary className={ui.btnOutline}>Edit restaurant</summary>
                <ActionForm action={editRestaurantAction} className={styles.editForm} closeDetailsOnSuccess>
                  <input type="hidden" name="itemId" value={item.id} />
                  <label className={ui.field}>
                    Name
                    <input className={ui.input} name="title" defaultValue={item.title} required maxLength={200} />
                  </label>
                  <label className={ui.field}>
                    City
                    <input className={ui.input} name="city" defaultValue={item.city ?? ""} maxLength={100} />
                  </label>
                  <label className={ui.field}>
                    Google Maps link (optional)
                    <input className={ui.input} name="mapsUrl" type="url" defaultValue={item.mapsUrl ?? ""} maxLength={2000} />
                  </label>
                  <label className={ui.field}>
                    Description (optional)
                    <textarea className={ui.textarea} name="description" defaultValue={item.description ?? ""} maxLength={2000} />
                  </label>
                  <button type="submit" className={ui.btnDark}>
                    Save
                  </button>
                </ActionForm>
              </details>
            )}
            {viewer.isAdmin && (
              <details className={`${ui.disclosure} ${styles.manageBox}`}>
                <summary className={`${ui.btnOutline} ${ui.danger}`}>Remove from {viewer.community.name}</summary>
                <ActionForm action={removeItemAction} className={ui.confirmBox}>
                  <input type="hidden" name="itemId" value={item.id} />
                  <span>
                    Remove “{item.title}” and its comments from {viewer.community.name}? People keep their own records.
                  </span>
                  <button type="submit" className={ui.btnDark}>
                    Yes, remove
                  </button>
                </ActionForm>
              </details>
            )}
          </div>
        )}

        <Comments viewer={viewer} itemId={item.id} category={item.category} threads={threads} />
      </main>
    </>
  );
}

function StatCard({
  big,
  label,
  people,
}: {
  big: React.ReactNode;
  label: string;
  people: (PersonRef & { note?: string })[];
}) {
  return (
    <details className={`${ui.disclosure} ${styles.statCard}`}>
      <summary>
        <span className={styles.statBig}>{big}</span>
        <span className={styles.statLabel}>
          {label}
          {people.length > 0 && " · see who"}
        </span>
      </summary>
      {people.length > 0 ? (
        <ul className={styles.people}>
          {people.map((p) => (
            <li key={`${p.id}-${p.note ?? ""}`}>
              <Link href={`/people/${p.id}`}>{p.name}</Link>
              {p.note && <span className={styles.note}> · {p.note}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.nobody}>Nobody yet.</p>
      )}
    </details>
  );
}
