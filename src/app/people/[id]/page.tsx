import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { signOutAction } from "@/app/actions";
import { Avatar } from "@/components/Avatar";
import { Header } from "@/components/Header";
import { Poster } from "@/components/Poster";
import ui from "@/components/ui.module.css";
import { getDb } from "@/db";
import type { User } from "@/db/schema";
import { CATEGORIES, getCategory } from "@/lib/categories";
import { monthYear, recordLabel } from "@/lib/format";
import { getMembership } from "@/server/memberships";
import { type ProfileEntry, getProfileLists } from "@/server/ranking";
import { getUserById } from "@/server/users";
import { getViewer } from "@/server/viewer";
import styles from "./profile.module.css";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function loadPerson(id: string): Promise<User> {
  const viewer = await getViewer();
  if (!UUID.test(id)) notFound();
  const db = getDb();
  const [person, membership] = await Promise.all([getUserById(db, id), getMembership(db, id, viewer.community.id)]);
  // Only people who are (or were) in the viewer's community.
  if (!person || !membership) notFound();
  return person;
}

export async function generateMetadata({ params }: PageProps<"/people/[id]">): Promise<Metadata> {
  const person = await loadPerson((await params).id);
  return { title: person.name };
}

export default async function ProfilePage({ params, searchParams }: PageProps<"/people/[id]">) {
  const { id } = await params;
  const viewer = await getViewer();
  const person = await loadPerson(id);
  const db = getDb();
  const membership = (await getMembership(db, person.id, viewer.community.id))!;
  const isMe = person.id === viewer.user.id;
  const removed = membership.removedAt !== null;

  const query = await searchParams;
  const tab = first(query.tab) === "done" || first(query.tab) === "want" ? first(query.tab)! : isMe ? "want" : "done";
  const categoryFilter = CATEGORIES.find((c) => c.id === first(query.category)) ?? null;

  const lists = removed ? { done: [], want: [] } : await getProfileLists(db, { userId: person.id, communityId: viewer.community.id });
  const countDone = (ids: string[]) => lists.done.filter((e) => ids.includes(e.item.category)).length;
  const shown = (tab === "want" ? lists.want : lists.done).filter(
    (e) => !categoryFilter || e.item.category === categoryFilter.id,
  );
  const href = (next: { tab?: string; category?: string | null }) => {
    const p = new URLSearchParams({ tab: next.tab ?? tab });
    const cat = next.category === undefined ? categoryFilter?.id : next.category;
    if (cat) p.set("category", cat);
    return `/people/${person.id}?${p}`;
  };
  const roleText = removed ? "former member" : membership.role === "admin" ? "admin" : "member";

  return (
    <>
      <Header viewer={viewer} active={null} />
      <main className={styles.main}>
        <div className={styles.head}>
          <Avatar name={person.name} id={person.id} size={84} />
          <div className={styles.who}>
            <h1 className={styles.name}>{person.name}</h1>
            <p className={styles.sub}>
              {viewer.community.name} · {roleText} · {removed ? "joined" : "member since"} {monthYear(membership.joinedAt)}
            </p>
            {isMe && (
              <div className={styles.meActions}>
                {viewer.isAdmin && (
                  <Link href="/admin" className={ui.btnOutline}>
                    Admin
                  </Link>
                )}
                <form action={signOutAction}>
                  <button type="submit" className={ui.btnOutline}>
                    Sign out
                  </button>
                </form>
              </div>
            )}
          </div>
          <dl className={styles.counts}>
            <Count n={countDone(["movie", "series"])} label="watched" />
            <Count n={countDone(["book"])} label="read" />
            <Count n={countDone(["restaurant"])} label="restaurants" />
            <Count n={lists.want.length} label="on the list" />
          </dl>
        </div>

        <div className={styles.bar}>
          <nav aria-label="Lists" className={styles.tabs}>
            <Link href={href({ tab: "done" })} aria-current={tab === "done" ? "page" : undefined}>
              Done · {lists.done.length}
            </Link>
            <Link href={href({ tab: "want" })} aria-current={tab === "want" ? "page" : undefined}>
              {isMe ? "Your watchlist" : "Want to"} · {lists.want.length}
            </Link>
          </nav>
          <nav aria-label="Category" className={styles.filters}>
            <Link href={href({ category: null })} aria-current={!categoryFilter ? "page" : undefined}>
              All
            </Link>
            {CATEGORIES.map((c) => (
              <Link key={c.id} href={href({ category: c.id })} aria-current={categoryFilter?.id === c.id ? "page" : undefined}>
                {c.label}
              </Link>
            ))}
          </nav>
        </div>

        {shown.length > 0 ? (
          <ul className={styles.grid}>
            {shown.map((entry) => (
              <Card key={entry.item.id} entry={entry} />
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>
            {removed
              ? `${person.name} is no longer in ${viewer.community.name}.`
              : tab === "want"
                ? isMe
                  ? "Your watchlist is empty. Use “+ Want to …” on a home page to add things."
                  : `Nothing on ${person.name}'s list${categoryFilter ? ` in ${categoryFilter.label.toLowerCase()}` : ""}.`
                : `${isMe ? "You haven't" : `${person.name} hasn't`} marked anything${categoryFilter ? ` in ${categoryFilter.label.toLowerCase()}` : ""} as done yet.`}
          </p>
        )}
      </main>
    </>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{n}</dd>
    </div>
  );
}

function Card({ entry }: { entry: ProfileEntry }) {
  const { item } = entry;
  const category = getCategory(item.category);
  const label = recordLabel(item.category, entry, { lowercase: true });
  // "Movie · ★★★★½ · liked" in the mockup; status first only when there's nothing else.
  const parts = label.split(" · ");
  const meta = [category.noun, ...(parts.length > 1 ? parts.slice(1).reverse() : parts)].join(" · ");
  return (
    <li>
      <Link href={`/items/${item.id}`} className={styles.card}>
        <Poster title={item.title} src={item.posterUrl} variant="card" />
        <span className={styles.cardTitle}>{item.title}</span>
        <span className={styles.cardMeta}>{meta}</span>
      </Link>
    </li>
  );
}
