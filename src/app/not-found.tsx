import Link from "next/link";
import { SimpleHeader } from "@/components/SimpleHeader";
import page from "@/components/Page.module.css";
import ui from "@/components/ui.module.css";

export default function NotFound() {
  return (
    <>
      <SimpleHeader />
      <main className={page.narrow}>
        <h1 className={page.title}>Not in the pot</h1>
        <div className={`${ui.card} ${page.prose}`}>
          <p>This page doesn&apos;t exist, or it isn&apos;t shared in your community.</p>
          <p>
            <Link href="/">Back to the pot</Link>
          </p>
        </div>
      </main>
    </>
  );
}
