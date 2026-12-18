import { like } from "drizzle-orm";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signInAsDemoUser, signInWithGoogle } from "@/app/actions";
import { PotLogo } from "@/components/PotLogo";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { getSessionUser } from "@/server/viewer";
import styles from "./signin.module.css";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  AccessDenied: "Sign in with a Google account whose email address is verified.",
  WorkspaceAccountRequired:
    "Sign in with your work Google account. A personal Google account with a work email address can't sign in.",
  CredentialsSignin: "That demo user doesn't exist. Run npm run db:seed?",
};

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  if (await getSessionUser()) redirect("/");
  const { error } = await searchParams;
  const errorMessage = typeof error === "string" ? (ERRORS[error] ?? "Signing in didn't work. Try again.") : null;

  const devLogin = isDevLoginEnabled();
  const demoUsers = devLogin
    ? await getDb()
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(like(users.email, "demo-%"))
        .orderBy(users.email)
    : [];

  return (
    <main className={styles.page}>
      <div className={styles.box}>
        <PotLogo size={56} strokeWidth={2} />
        <h1 className={styles.title}>The Culture Pot</h1>
        <p className={styles.tagline}>What your colleagues watched, read and ate, and what they want to try next.</p>
        {errorMessage && (
          <p role="alert" className={styles.error}>
            {errorMessage}
          </p>
        )}
        <form action={signInWithGoogle}>
          <button type="submit" className={styles.google}>
            <GoogleIcon />
            Sign in with Google
          </button>
        </form>

        {devLogin && (
          <form action={signInAsDemoUser} className={styles.dev}>
            <label htmlFor="demo-email">Local only: sign in as a demo user</label>
            <div className={styles.devRow}>
              <select id="demo-email" name="email" required>
                {demoUsers.map((u) => (
                  <option key={u.email} value={u.email}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
              <button type="submit">Sign in as demo user</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
