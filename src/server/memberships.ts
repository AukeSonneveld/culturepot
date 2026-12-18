import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { type Community, type Membership, type Role, communities, memberships, users } from "@/db/schema";
import { logActivity } from "./activity";
import { ForbiddenError, NotFoundError, NotMemberError } from "./errors";
import { emailDomain, normalizeEmail, parseAdminEmails } from "./rules";

export async function getCommunityBySlug(db: Db, slug: string): Promise<Community | null> {
  const [community] = await db.select().from(communities).where(eq(communities.slug, slug));
  return community ?? null;
}

/** The membership in any state, including removed (e.g. to show a former member's profile). */
export async function getMembership(db: Db, userId: string, communityId: string): Promise<Membership | null> {
  const [membership] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.communityId, communityId)));
  return membership ?? null;
}

/** The membership if it exists and is not removed. */
export async function getActiveMembership(
  db: Db,
  userId: string,
  communityId: string,
): Promise<Membership | null> {
  const [membership] = await db
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.communityId, communityId),
        isNull(memberships.removedAt),
      ),
    );
  return membership ?? null;
}

/** Throws NotMemberError unless the user is an active member. */
export async function requireMember(db: Db, userId: string, communityId: string): Promise<Membership> {
  const membership = await getActiveMembership(db, userId, communityId);
  if (!membership) throw new NotMemberError();
  return membership;
}

/** Throws NotMemberError / ForbiddenError unless the user is an active admin. */
export async function requireAdmin(db: Db, userId: string, communityId: string): Promise<Membership> {
  const membership = await requireMember(db, userId, communityId);
  if (membership.role !== "admin") throw new ForbiddenError("Only admins can do this");
  return membership;
}

/** The email domains communities auto-join people from. */
export async function listCommunityEmailDomains(db: Db): Promise<string[]> {
  const rows = await db
    .select({ emailDomain: communities.emailDomain })
    .from(communities)
    .where(isNotNull(communities.emailDomain));
  return rows.map((r) => r.emailDomain!);
}

export type UserCommunity = Community & { role: Role; joinedAt: Date };

/** Communities the user is an active member of. Empty means "no access yet". */
export async function listUserCommunities(db: Db, userId: string): Promise<UserCommunity[]> {
  const rows = await db
    .select({ community: communities, role: memberships.role, joinedAt: memberships.joinedAt })
    .from(memberships)
    .innerJoin(communities, eq(communities.id, memberships.communityId))
    .where(and(eq(memberships.userId, userId), isNull(memberships.removedAt)))
    .orderBy(asc(communities.name));
  return rows.map((r) => ({ ...r.community, role: r.role, joinedAt: r.joinedAt }));
}

export type Member = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  joinedAt: Date;
};

/** Active members, admins first, then by name. */
export async function listMembers(db: Db, communityId: string): Promise<Member[]> {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      image: users.image,
      role: memberships.role,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.communityId, communityId), isNull(memberships.removedAt)))
    .orderBy(sql`${memberships.role} = 'admin' desc`, asc(users.name));
}

/**
 * Joins the user to every community whose email_domain is `workspaceDomain`: the
 * domain the sign-in proved the account belongs to (see googleWorkspaceDomain), or
 * null for none. It must also be the domain of the user's email.
 * A membership that exists (even a removed one) is never re-created. Emails in
 * INITIAL_ADMIN_EMAILS (or `options.initialAdminEmails`) become admin.
 * Returns the ids of communities joined now.
 */
export async function ensureAutoJoin(
  db: Db,
  user: { id: string; email: string },
  workspaceDomain: string | null,
  options: { initialAdminEmails?: string[] } = {},
): Promise<string[]> {
  const adminEmails = options.initialAdminEmails ?? parseAdminEmails(process.env.INITIAL_ADMIN_EMAILS);
  const isInitialAdmin = adminEmails.includes(normalizeEmail(user.email));
  const domain = emailDomain(user.email);
  if (!domain || workspaceDomain === null || normalizeEmail(workspaceDomain) !== domain) return [];

  return db.transaction(async (tx) => {
    const matching = await tx
      .select({ id: communities.id, membership: memberships })
      .from(communities)
      .leftJoin(
        memberships,
        and(eq(memberships.communityId, communities.id), eq(memberships.userId, user.id)),
      )
      .where(sql`lower(${communities.emailDomain}) = ${domain}`);

    const joined: string[] = [];
    for (const { id: communityId, membership } of matching) {
      if (!membership) {
        const role: Role = isInitialAdmin ? "admin" : "member";
        const inserted = await tx
          .insert(memberships)
          .values({ communityId, userId: user.id, role })
          .onConflictDoNothing()
          .returning();
        if (inserted.length === 0) continue;
        joined.push(communityId);
        await logActivity(tx, {
          actorId: user.id,
          type: "member_joined",
          communityId,
          data: { auto: true, role },
        });
      } else if (isInitialAdmin && !membership.removedAt && membership.role !== "admin") {
        await tx
          .update(memberships)
          .set({ role: "admin" })
          .where(and(eq(memberships.communityId, communityId), eq(memberships.userId, user.id)));
        await logActivity(tx, {
          actorId: user.id,
          type: "member_made_admin",
          communityId,
          data: { userId: user.id, initialAdmin: true },
        });
      }
    }
    return joined;
  });
}

/** Admin only. Marks the membership removed; the last admin can't be removed, nor leave. */
export async function removeMember(
  db: Db,
  actorId: string,
  input: { communityId: string; userId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await requireAdmin(tx, actorId, input.communityId);
    const target = await getActiveMembership(tx, input.userId, input.communityId);
    if (!target) throw new NotFoundError("Member not found");

    if (target.role === "admin") {
      const admins = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(
          and(
            eq(memberships.communityId, input.communityId),
            eq(memberships.role, "admin"),
            isNull(memberships.removedAt),
          ),
        )
        // A fixed lock order, so two admins leaving at once can't deadlock.
        .orderBy(asc(memberships.userId))
        .for("update");
      if (admins.length <= 1) {
        throw new ForbiddenError(
          input.userId === actorId
            ? "You're the last admin: make someone else admin before you leave"
            : "The last admin cannot be removed",
        );
      }
    }

    await tx
      .update(memberships)
      .set({ removedAt: sql`now()` })
      .where(
        and(eq(memberships.communityId, input.communityId), eq(memberships.userId, input.userId)),
      );
    await logActivity(tx, {
      actorId,
      type: "member_removed",
      communityId: input.communityId,
      data: { userId: input.userId },
    });
  });
}

/** Admin only. Makes an active member admin; no-op if they already are. */
export async function makeAdmin(
  db: Db,
  actorId: string,
  input: { communityId: string; userId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await requireAdmin(tx, actorId, input.communityId);
    const target = await getActiveMembership(tx, input.userId, input.communityId);
    if (!target) throw new NotFoundError("Member not found");
    if (target.role === "admin") return;

    await tx
      .update(memberships)
      .set({ role: "admin" })
      .where(
        and(eq(memberships.communityId, input.communityId), eq(memberships.userId, input.userId)),
      );
    await logActivity(tx, {
      actorId,
      type: "member_made_admin",
      communityId: input.communityId,
      data: { userId: input.userId },
    });
  });
}
