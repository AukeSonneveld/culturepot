import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOutAction } from "@/app/actions";
import { SimpleHeader } from "@/components/SimpleHeader";
import page from "@/components/Page.module.css";
import ui from "@/components/ui.module.css";
import { getDb } from "@/db";
import { listUserCommunities } from "@/server/memberships";
import { getSessionUser } from "@/server/viewer";

export const metadata: Metadata = { title: "No access yet" };

export default async function NoAccessPage() {
  const user = await getSessionUser();
  if (!user) redirect("/signin");
  if ((await listUserCommunities(getDb(), user.id)).length > 0) redirect("/");

  return (
    <>
      <SimpleHeader />
      <main className={page.narrow}>
        <h1 className={page.title}>No access yet</h1>
        <div className={`${ui.card} ${page.prose}`}>
          <p>
            The Culture Pot is for Breeze colleagues for now: people signing in with their Breeze Google account get
            in automatically.
          </p>
          <p>
            You&apos;re signed in as <b>{user.email}</b>. If you think you should have access, ask one of the Breeze
            admins.
          </p>
          <form action={signOutAction}>
            <button type="submit" className={ui.btnDark}>
              Sign out
            </button>
          </form>
        </div>
      </main>
    </>
  );
}
