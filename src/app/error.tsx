"use client";

import Link from "next/link";
import page from "@/components/Page.module.css";
import ui from "@/components/ui.module.css";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className={page.narrow}>
      <h1 className={page.title}>Something went wrong</h1>
      <div className={`${ui.card} ${page.prose}`}>
        <p>That didn&apos;t work. Try again, or go back to the pot.</p>
        <p style={{ display: "flex", gap: 12 }}>
          <button type="button" className={ui.btnDark} onClick={reset}>
            Try again
          </button>
          <Link href="/" className={ui.btnOutline}>
            Back to the pot
          </Link>
        </p>
      </div>
    </main>
  );
}
