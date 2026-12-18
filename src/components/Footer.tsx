import Link from "next/link";
import styles from "./Footer.module.css";

/** On every page. TMDB's API terms require this attribution. */
export function Footer() {
  return (
    <footer className={styles.footer}>
      <p>
        Movie and series data from{" "}
        <a href="https://www.themoviedb.org" rel="noopener noreferrer" target="_blank">
          TMDB
        </a>
        . This product uses the TMDB API but is not endorsed or certified by TMDB.
      </p>
      <p>
        Book data from{" "}
        <a href="https://openlibrary.org" rel="noopener noreferrer" target="_blank">
          Open Library
        </a>
        . · <Link href="/privacy">Privacy</Link>
      </p>
    </footer>
  );
}
