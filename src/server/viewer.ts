// Who is looking: every page and server action goes through here.
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import { getDb } from "@/db";
import type { Role, User } from "@/db/schema";
import { type UserCommunity, listUserCommunities } from "./memberships";
import { getUserById } from "./users";

export type Viewer = {
  user: User;
  community: UserCommunity;
  role: Role;
  isAdmin: boolean;
};

/** The signed-in user from the session, or null. */
export const getSessionUser = cache(async (): Promise<User | null> => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  return getUserById(getDb(), userId);
});

/** The domain the current sign-in may auto-join communities with (see src/auth.ts). */
export async function getSessionWorkspaceDomain(): Promise<string | null> {
  return (await auth())?.workspaceDomain ?? null;
}

/**
 * The signed-in member and their community. Redirects to /signin without a
 * session and to /no-access without an active membership. v1 has one community,
 * so it is the viewer's single active membership; a slug can pick one later.
 */
export const getViewer = cache(async (communitySlug?: string): Promise<Viewer> => {
  const user = await getSessionUser();
  if (!user) redirect("/signin");
  const communities = await listUserCommunities(getDb(), user.id);
  const community = communitySlug ? communities.find((c) => c.slug === communitySlug) : communities[0];
  if (!community) redirect("/no-access");
  return { user, community, role: community.role, isAdmin: community.role === "admin" };
});
