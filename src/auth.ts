// Auth.js: Google sign-in with JWT sessions and no adapter. Our own users table is
// filled on sign-in (upsertUser + ensureAutoJoin); the session carries our user id
// and the Google Workspace domain the account proved (for auto-join on /no-access).
// AUTH_SECRET, AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET, AUTH_TRUST_HOST and
// AUTH_REDIRECT_PROXY_URL (preview deployments) are read from the environment by Auth.js.
import NextAuth, { type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { getDb } from "@/db";
import { isDemoEmail, isDevLoginEnabled } from "@/lib/dev-login";
import { ensureAutoJoin, listCommunityEmailDomains } from "@/server/memberships";
import { emailDomain, googleWorkspaceDomain, isRefusedGoogleSignIn } from "@/server/rules";
import { getUserByEmail, upsertUser } from "@/server/users";

declare module "next-auth" {
  interface Session {
    user: { id: string } & DefaultSession["user"];
    /** The domain this sign-in may auto-join communities with; null for none. */
    workspaceDomain: string | null;
  }
}

export const DEV_LOGIN_PROVIDER = "dev-login";

/** Local only: sign in as one of the seeded demo-* users without Google. */
function devLoginProvider(): Provider {
  return Credentials({
    id: DEV_LOGIN_PROVIDER,
    name: "Demo user",
    credentials: { email: { label: "Demo user email", type: "email" } },
    async authorize(credentials) {
      if (!isDevLoginEnabled()) return null;
      const email = String(credentials?.email ?? "");
      if (!isDemoEmail(email)) return null;
      const user = await getUserByEmail(getDb(), email);
      return user ? { id: user.id, email: user.email, name: user.name } : null;
    },
  });
}

const providers: Provider[] = [Google];
// `isDevLoginEnabled` reads the inlined NODE_ENV, so production builds never register it.
if (isDevLoginEnabled()) providers.push(devLoginProvider());

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt" },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider === "google") {
        // Only Google accounts whose email Google has verified.
        if (profile?.email_verified !== true || typeof profile.email !== "string") return false;
        const communityDomains = await listCommunityEmailDomains(getDb());
        return isRefusedGoogleSignIn(profile.email, profile.hd, communityDomains)
          ? "/signin?error=WorkspaceAccountRequired"
          : true;
      }
      return account?.provider === DEV_LOGIN_PROVIDER && isDevLoginEnabled();
    },
    async jwt({ token, account, profile, user }) {
      if (!account) return token; // Not a sign-in: keep the token as is.
      const db = getDb();
      if (account.provider === "google" && profile?.email) {
        const dbUser = await upsertUser(db, {
          email: profile.email,
          name: profile.name ?? "",
          image: typeof profile.picture === "string" ? profile.picture : null,
        });
        // Auto-join only with a Google Workspace account of that domain (the `hd` claim).
        const workspaceDomain = googleWorkspaceDomain(dbUser.email, profile.hd);
        await ensureAutoJoin(db, dbUser, workspaceDomain);
        token.userId = dbUser.id;
        token.workspaceDomain = workspaceDomain;
      } else if (account.provider === DEV_LOGIN_PROVIDER && user?.id && user.email) {
        // Seeded demo users count as members of their email domain.
        const workspaceDomain = emailDomain(user.email);
        await ensureAutoJoin(db, { id: user.id, email: user.email }, workspaceDomain);
        token.userId = user.id;
        token.workspaceDomain = workspaceDomain;
      }
      return token;
    },
    session({ session, token }) {
      if (typeof token.userId === "string") session.user.id = token.userId;
      session.workspaceDomain = typeof token.workspaceDomain === "string" ? token.workspaceDomain : null;
      return session;
    },
  },
});
