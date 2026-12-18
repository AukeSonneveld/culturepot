import { afterEach, expect, it } from "vitest";
import { activityLog } from "@/db/schema";
import { ForbiddenError, NotFoundError, NotMemberError } from "@/server/errors";
import {
  ensureAutoJoin,
  getActiveMembership,
  getMembership,
  listMembers,
  listUserCommunities,
  makeAdmin,
  removeMember,
  requireAdmin,
  requireMember,
} from "@/server/memberships";
import { getUserByEmail, upsertUser } from "@/server/users";
import { activityTypes, addMember, describeDb, makeCommunity, makeUser, setupTestDb } from "./helpers";

const db = setupTestDb();
const originalAdmins = process.env.INITIAL_ADMIN_EMAILS;

afterEach(() => {
  if (originalAdmins === undefined) delete process.env.INITIAL_ADMIN_EMAILS;
  else process.env.INITIAL_ADMIN_EMAILS = originalAdmins;
});

describeDb("users", () => {
  it("upserts by lowercased email", async () => {
    const first = await upsertUser(db, { email: "Anna@Breeze.Social", name: "Anna" });
    const again = await upsertUser(db, { email: "anna@breeze.social", name: "Anna B", image: "https://x/a.png" });
    expect(again).toMatchObject({ id: first.id, email: "anna@breeze.social", name: "Anna B" });
    expect(await getUserByEmail(db, "ANNA@breeze.social")).toMatchObject({ id: first.id });
  });
});

describeDb("ensureAutoJoin", () => {
  it("joins communities matching the email domain, once", async () => {
    const breeze = await makeCommunity(db, "breeze", "breeze.social");
    await makeCommunity(db, "other", "other.com");
    await makeCommunity(db, "closed", null);
    const anna = await upsertUser(db, { email: "anna@Breeze.social", name: "Anna" });

    expect(await ensureAutoJoin(db, anna, "breeze.social", { initialAdminEmails: [] })).toEqual([breeze.id]);
    expect(await ensureAutoJoin(db, anna, "breeze.social", { initialAdminEmails: [] })).toEqual([]);
    expect((await listUserCommunities(db, anna.id)).map((c) => [c.slug, c.role])).toEqual([
      ["breeze", "member"],
    ]);
    expect(await activityTypes(db)).toEqual(["member_joined"]);

    const outsider = await upsertUser(db, { email: "x@gmail.com", name: "X" });
    expect(await ensureAutoJoin(db, outsider, "gmail.com")).toEqual([]);
    expect(await listUserCommunities(db, outsider.id)).toEqual([]);
  });

  it("joins only with a proven workspace domain that matches the email", async () => {
    await makeCommunity(db, "breeze", "breeze.social");
    await makeCommunity(db, "other", "other.com");
    // A personal Google account registered with a work address proves no domain.
    const personal = await upsertUser(db, { email: "anna@breeze.social", name: "Anna" });
    expect(await ensureAutoJoin(db, personal, null, { initialAdminEmails: [] })).toEqual([]);
    expect(await ensureAutoJoin(db, personal, "other.com", { initialAdminEmails: [] })).toEqual([]);
    expect(await listUserCommunities(db, personal.id)).toEqual([]);
    expect(await ensureAutoJoin(db, personal, "Breeze.Social", { initialAdminEmails: [] })).toHaveLength(1);
  });

  it("does not re-add a removed member", async () => {
    const breeze = await makeCommunity(db, "breeze", "breeze.social");
    const admin = await makeUser(db, "Admin");
    await addMember(db, breeze.id, admin.id, "admin");
    const anna = await upsertUser(db, { email: "anna@breeze.social", name: "Anna" });
    await ensureAutoJoin(db, anna, "breeze.social", { initialAdminEmails: [] });
    await removeMember(db, admin.id, { communityId: breeze.id, userId: anna.id });

    expect(await ensureAutoJoin(db, anna, "breeze.social", { initialAdminEmails: [] })).toEqual([]);
    expect(await getActiveMembership(db, anna.id, breeze.id)).toBeNull();
  });

  it("makes INITIAL_ADMIN_EMAILS admin when they join", async () => {
    const breeze = await makeCommunity(db, "breeze", "breeze.social");
    process.env.INITIAL_ADMIN_EMAILS = "someone@else.com, Boss@breeze.social";
    const boss = await upsertUser(db, { email: "boss@breeze.social", name: "Boss" });
    const anna = await upsertUser(db, { email: "anna@breeze.social", name: "Anna" });
    await ensureAutoJoin(db, boss, "breeze.social");
    await ensureAutoJoin(db, anna, "breeze.social");
    expect((await getActiveMembership(db, boss.id, breeze.id))?.role).toBe("admin");
    expect((await getActiveMembership(db, anna.id, breeze.id))?.role).toBe("member");
    const rows = await db.select().from(activityLog).orderBy(activityLog.id);
    expect(rows[0]).toMatchObject({ type: "member_joined", actorId: boss.id, data: { role: "admin" } });
  });

  it("promotes an existing member who is listed as initial admin", async () => {
    const breeze = await makeCommunity(db, "breeze", "breeze.social");
    const boss = await upsertUser(db, { email: "boss@breeze.social", name: "Boss" });
    await ensureAutoJoin(db, boss, "breeze.social", { initialAdminEmails: [] });
    await ensureAutoJoin(db, boss, "breeze.social", { initialAdminEmails: ["boss@breeze.social"] });
    expect((await getActiveMembership(db, boss.id, breeze.id))?.role).toBe("admin");
  });
});

describeDb("member management", () => {
  async function setup() {
    const community = await makeCommunity(db);
    const admin = await makeUser(db, "Admin");
    const anna = await makeUser(db, "Anna");
    const ben = await makeUser(db, "Ben");
    await addMember(db, community.id, admin.id, "admin");
    await addMember(db, community.id, anna.id);
    await addMember(db, community.id, ben.id);
    return { community, admin, anna, ben, c: community.id };
  }

  it("requireMember / requireAdmin", async () => {
    const { c, admin, anna } = await setup();
    const outsider = await makeUser(db, "Outsider");
    await expect(requireMember(db, outsider.id, c)).rejects.toThrow(NotMemberError);
    await expect(requireAdmin(db, anna.id, c)).rejects.toThrow(ForbiddenError);
    expect((await requireAdmin(db, admin.id, c)).role).toBe("admin");
  });

  it("only admins remove members and make admins", async () => {
    const { c, admin, anna, ben } = await setup();
    await expect(removeMember(db, anna.id, { communityId: c, userId: ben.id })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(makeAdmin(db, anna.id, { communityId: c, userId: anna.id })).rejects.toThrow(ForbiddenError);

    await makeAdmin(db, admin.id, { communityId: c, userId: anna.id });
    await makeAdmin(db, admin.id, { communityId: c, userId: anna.id }); // no-op
    await removeMember(db, anna.id, { communityId: c, userId: ben.id });
    expect(await getMembership(db, ben.id, c)).toMatchObject({ role: "member", removedAt: expect.any(Date) });
    expect(await getActiveMembership(db, ben.id, c)).toBeNull();
    await expect(removeMember(db, anna.id, { communityId: c, userId: ben.id })).rejects.toThrow(NotFoundError);
    await expect(makeAdmin(db, admin.id, { communityId: c, userId: ben.id })).rejects.toThrow(NotFoundError);

    expect((await listMembers(db, c)).map((m) => [m.name, m.role])).toEqual([
      ["Admin", "admin"],
      ["Anna", "admin"],
    ]);
    expect(await activityTypes(db)).toEqual(["member_made_admin", "member_removed"]);
  });

  it("the last admin cannot remove themselves; another admin can be removed", async () => {
    const { c, admin, anna } = await setup();
    await expect(removeMember(db, admin.id, { communityId: c, userId: admin.id })).rejects.toThrow(
      /last admin/,
    );
    await makeAdmin(db, admin.id, { communityId: c, userId: anna.id });
    await removeMember(db, admin.id, { communityId: c, userId: admin.id });
    expect(await getActiveMembership(db, admin.id, c)).toBeNull();
    // A removed admin has no powers left.
    await expect(makeAdmin(db, admin.id, { communityId: c, userId: admin.id })).rejects.toThrow(NotMemberError);
  });

  it("of two admins leaving at once, only one gets out", async () => {
    // The race needs the calls to overlap, which one round doesn't always manage.
    for (let round = 0; round < 10; round++) {
      const c = (await makeCommunity(db, `race-${round}`)).id;
      const admin = await makeUser(db, "Admin");
      const anna = await makeUser(db, "Anna");
      await addMember(db, c, admin.id, "admin");
      await addMember(db, c, anna.id, "admin");
      const results = await Promise.allSettled([
        removeMember(db, admin.id, { communityId: c, userId: admin.id }),
        removeMember(db, anna.id, { communityId: c, userId: anna.id }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(ForbiddenError);
      expect((await listMembers(db, c)).filter((m) => m.role === "admin")).toHaveLength(1);
    }
  });
});
