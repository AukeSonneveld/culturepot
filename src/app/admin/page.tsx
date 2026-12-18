import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { makeAdminAction, removeMemberAction } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Avatar } from "@/components/Avatar";
import { Header } from "@/components/Header";
import page from "@/components/Page.module.css";
import ui from "@/components/ui.module.css";
import { getDb } from "@/db";
import { pluralize, shortDate } from "@/lib/format";
import { listMembers } from "@/server/memberships";
import { getViewer } from "@/server/viewer";
import styles from "./admin.module.css";

export const metadata: Metadata = { title: "Admin" };

export default async function AdminPage() {
  const viewer = await getViewer();
  if (!viewer.isAdmin) notFound();
  const members = await listMembers(getDb(), viewer.community.id);

  return (
    <>
      <Header viewer={viewer} active={null} />
      <main className={`${page.narrow} ${styles.main}`}>
        <div>
          <p className={styles.kicker}>{viewer.community.name} · admin</p>
          <h1 className={page.title}>Members</h1>
        </div>
        <p className={styles.intro}>
          {pluralize(members.length, "member")}. Removed members lose access; their comments stay and their records
          stop counting here. Admins can delete any comment, remove items and members, and make others admin.
        </p>
        <ul className={styles.list}>
          {members.map((m) => {
            const isMe = m.id === viewer.user.id;
            return (
              <li key={m.id} className={styles.member}>
                <Avatar name={m.name} id={m.id} size={40} />
                <div className={styles.who}>
                  <Link href={`/people/${m.id}`} className={styles.name}>
                    {m.name}
                    {isMe && " (you)"}
                  </Link>
                  <span className={styles.email}>{m.email}</span>
                  <span className={styles.meta}>
                    {m.role === "admin" && <span className={styles.role}>Admin</span>} Joined {shortDate(m.joinedAt)}
                  </span>
                </div>
                <div className={styles.actions}>
                  {m.role !== "admin" && (
                    <ActionForm action={makeAdminAction}>
                      <input type="hidden" name="userId" value={m.id} />
                      <button type="submit" className={ui.btnOutline}>
                        Make admin
                      </button>
                    </ActionForm>
                  )}
                  <details className={ui.disclosure}>
                    <summary className={`${ui.btnOutline} ${ui.danger}`}>{isMe ? "Leave" : "Remove"}</summary>
                    <ActionForm action={removeMemberAction} className={ui.confirmBox} closeDetailsOnSuccess>
                      <input type="hidden" name="userId" value={m.id} />
                      <span>
                        {isMe
                          ? `Remove yourself from ${viewer.community.name}? You lose access.`
                          : `Remove ${m.name} from ${viewer.community.name}?`}
                      </span>
                      <button type="submit" className={ui.btnDark}>
                        Yes, remove
                      </button>
                    </ActionForm>
                  </details>
                </div>
              </li>
            );
          })}
        </ul>
      </main>
    </>
  );
}
