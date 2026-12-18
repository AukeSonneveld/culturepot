import Link from "next/link";
import styles from "./Header.module.css";
import { PotLogo } from "./PotLogo";

/** The wine bar with only the logo, for pages outside the community (privacy, no access). */
export function SimpleHeader() {
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand}>
          <PotLogo />
          <span>The Culture Pot</span>
        </Link>
      </div>
    </header>
  );
}
