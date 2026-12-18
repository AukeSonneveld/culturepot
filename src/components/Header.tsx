import Link from "next/link";
import type { Category } from "@/db/schema";
import { CATEGORIES } from "@/lib/categories";
import { initials } from "@/lib/format";
import type { Viewer } from "@/server/viewer";
import styles from "./Header.module.css";
import { PotLogo } from "./PotLogo";

/** `active`: the category pill to highlight; "all" for the All home, null for none. */
export function Header({ viewer, active }: { viewer: Viewer; active: Category | "all" | null }) {
  const pills = [{ key: "all", href: "/", label: "All" }, ...CATEGORIES.map((c) => ({ key: c.id, href: `/${c.slug}`, label: c.label }))];
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand}>
          <PotLogo />
          <span>The Culture Pot</span>
        </Link>
        <nav aria-label="Categories" className={styles.nav}>
          {pills.map((pill) => (
            <Link
              key={pill.key}
              href={pill.href}
              className={styles.pill}
              aria-current={pill.key === active ? "page" : undefined}
            >
              {pill.label}
            </Link>
          ))}
        </nav>
        <div className={styles.right}>
          {viewer.isAdmin && (
            <Link href="/admin" className={styles.adminLink}>
              Admin
            </Link>
          )}
          <Link href={`/people/${viewer.user.id}`} aria-label="Your profile" className={styles.avatar}>
            {initials(viewer.user.name)}
          </Link>
        </div>
      </div>
    </header>
  );
}
