import type { Metadata } from "next";
import { SimpleHeader } from "@/components/SimpleHeader";
import page from "@/components/Page.module.css";
import ui from "@/components/ui.module.css";
import { CONTACT_EMAIL } from "@/lib/contact";

export const metadata: Metadata = { title: "Privacy" };

/** Public: no session needed (Google requires a privacy policy URL for the OAuth app). */
export default function PrivacyPage() {
  return (
    <>
      <SimpleHeader />
      <main className={page.narrow}>
        <h1 className={page.title}>Privacy</h1>
        <div className={`${ui.card} ${page.prose}`}>
          <section>
            <h2>What we store</h2>
            <p>
              Your name, email address and avatar from your Google account, plus what you do here: your records of
              items (status, likes and ratings), your comments, and a log of your actions.
            </p>
          </section>
          <section>
            <h2>Who sees it</h2>
            <p>Members of your communities. Records and comments are not anonymous.</p>
          </section>
          <section>
            <h2>What we don&apos;t do</h2>
            <p>
              No ads and no tracking. Nothing is shared with third parties beyond hosting (Vercel, Neon) and the TMDB
              and Open Library lookups, which only receive your search terms.
            </p>
          </section>
          <section>
            <h2>Deleting your data</h2>
            <p>
              Email the admin at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we&apos;ll delete it.
            </p>
          </section>
        </div>
      </main>
    </>
  );
}
