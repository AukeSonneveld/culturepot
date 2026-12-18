import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { type ActivityType, type Item, type ItemRecord, type Reaction, type RecordStatus, records } from "@/db/schema";
import { logActivity } from "./activity";
import {
  type CreateItemInput,
  ensureCommunityItems,
  requireItemInCommunity,
  showAddedItem,
  upsertCatalogItem,
} from "./items";
import { requireMember } from "./memberships";
import { type RecordChange, type RecordState, applyRecordChange, isSameRecord } from "./rules";

export async function getRecord(db: Db, userId: string, itemId: string): Promise<ItemRecord | null> {
  const [record] = await db
    .select()
    .from(records)
    .where(and(eq(records.userId, userId), eq(records.itemId, itemId)));
  return record ?? null;
}

const snapshot = (r: RecordState | null) =>
  r && { status: r.status, reaction: r.reaction, rating: r.rating };

/** Where a record is changed from: the actor must be an active member, and the item shown there. */
export type RecordTarget = { communityId: string; itemId: string };

async function requireRecordTarget(db: Db, actorId: string, target: RecordTarget) {
  await requireMember(db, actorId, target.communityId);
  await requireItemInCommunity(db, target.itemId, target.communityId);
}

/**
 * The change to make given the current record, or null for none. It is picked
 * inside the record's row lock, so the read and the write are one step.
 */
type PickChange = (current: RecordState | null) => RecordChange | null;

async function changeRecord(
  db: Db,
  actorId: string,
  target: RecordTarget,
  pick: PickChange,
  type: ActivityType,
): Promise<ItemRecord | null> {
  return db.transaction(async (tx) => {
    await requireRecordTarget(tx, actorId, target);
    const { record, changed } = await writeRecord(tx, actorId, target.itemId, pick, type);
    if (changed) await showRecordedItem(tx, actorId, target.itemId);
    return record;
  });
}

/**
 * Applies the picked change to the actor's record with its row locked (or just
 * inserted), and logs it. Lock order, wherever a transaction touches both: the
 * record row first, then community_items. changeRecord and addItem both follow
 * it, so they can't deadlock each other.
 */
async function writeRecord(
  tx: Db,
  actorId: string,
  itemId: string,
  pick: PickChange,
  type: ActivityType,
): Promise<{ record: ItemRecord | null; changed: boolean }> {
  const lockRecord = async () => {
    const [row] = await tx
      .select()
      .from(records)
      .where(and(eq(records.userId, actorId), eq(records.itemId, itemId)))
      .for("update");
    return row ?? null;
  };
  const now = new Date();
  const apply = (current: RecordState | null) => {
    const change = pick(current);
    return change && applyRecordChange(current, change, now);
  };
  let current = await lockRecord();

  if (!current) {
    const first = apply(null);
    if (!first) return { record: null, changed: false };
    // Parallel first changes: one insert wins, the others wait for it and then update its row.
    const [inserted] = await tx
      .insert(records)
      .values({ ...first, userId: actorId, itemId, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: [records.userId, records.itemId] })
      .returning();
    if (inserted) {
      await logRecordChange(tx, actorId, itemId, type, null, first);
      return { record: inserted, changed: true };
    }
    current = await lockRecord();
    if (!current) throw new Error("The record was created and deleted concurrently");
  }

  const next = apply(current);
  if (!next || isSameRecord(current, next)) return { record: current, changed: false };
  const [saved] = await tx
    .update(records)
    .set({ ...next, updatedAt: now })
    .where(eq(records.id, current.id))
    .returning();
  await logRecordChange(tx, actorId, itemId, type, current, next);
  return { record: saved, changed: true };
}

function logRecordChange(
  tx: Db,
  actorId: string,
  itemId: string,
  type: ActivityType,
  before: RecordState | null,
  after: RecordState,
) {
  return logActivity(tx, { actorId, type, itemId, data: { before: snapshot(before), after: snapshot(after) } });
}

/** Shows a recorded item in the actor's communities where it wasn't yet. */
async function showRecordedItem(tx: Db, actorId: string, itemId: string) {
  const appearedIn = await ensureCommunityItems(tx, actorId, itemId);
  await logActivity(
    tx,
    appearedIn.map((communityId) => ({
      actorId,
      type: "item_added" as const,
      communityId,
      itemId,
      data: { created: false, via: "record" },
    })),
  );
}

/** Want / done. Switching to want clears reaction and rating. */
export function setStatus(
  db: Db,
  actorId: string,
  input: RecordTarget & { status: RecordStatus },
): Promise<ItemRecord | null> {
  return changeRecord(db, actorId, input, () => ({ kind: "status", status: input.status }), "record_status");
}

/** "+ Want to …": want if the actor has no record of the item yet; an existing record stays as it is. */
export function setWantIfNoRecord(db: Db, actorId: string, input: RecordTarget): Promise<ItemRecord | null> {
  const pick: PickChange = (current) => (current ? null : { kind: "status", status: "want" });
  return changeRecord(db, actorId, input, pick, "record_status");
}

/** Like / dislike / null to clear. A reaction implies status done. */
export function setReaction(
  db: Db,
  actorId: string,
  input: RecordTarget & { reaction: Reaction | null },
): Promise<ItemRecord | null> {
  return changeRecord(db, actorId, input, () => ({ kind: "reaction", reaction: input.reaction }), "record_reaction");
}

/** The item page's like / dislike button: pressing the current reaction clears it. */
export function toggleReaction(
  db: Db,
  actorId: string,
  input: RecordTarget & { reaction: Reaction },
): Promise<ItemRecord | null> {
  const pick: PickChange = (current) => ({
    kind: "reaction",
    reaction: current?.reaction === input.reaction ? null : input.reaction,
  });
  return changeRecord(db, actorId, input, pick, "record_reaction");
}

/** Rating 1–10 (half stars) or null to clear. A rating implies status done. */
export function setRating(
  db: Db,
  actorId: string,
  input: RecordTarget & { rating: number | null },
): Promise<ItemRecord | null> {
  return changeRecord(db, actorId, input, () => ({ kind: "rating", rating: input.rating }), "record_rating");
}

/** The item page's rating control: pressing the current rating clears it. */
export function toggleRating(
  db: Db,
  actorId: string,
  input: RecordTarget & { rating: number },
): Promise<ItemRecord | null> {
  const pick: PickChange = (current) => ({
    kind: "rating",
    rating: current?.rating === input.rating ? null : input.rating,
  });
  return changeRecord(db, actorId, input, pick, "record_rating");
}

/** Deletes the actor's record of the item; no-op if there is none. */
export async function clearRecord(db: Db, actorId: string, input: RecordTarget): Promise<void> {
  await db.transaction(async (tx) => {
    await requireRecordTarget(tx, actorId, input);
    const [deleted] = await tx
      .delete(records)
      .where(and(eq(records.userId, actorId), eq(records.itemId, input.itemId)))
      .returning();
    if (!deleted) return;
    await logActivity(tx, {
      actorId,
      type: "record_cleared",
      itemId: input.itemId,
      data: { before: snapshot(deleted) },
    });
  });
}

/**
 * Adds an item (see createItem) and, if given, the actor's status for it, in one
 * transaction: if the status fails, nothing is added. The actor must be an active
 * member of the community.
 */
export async function addItem(
  db: Db,
  actorId: string,
  input: { communityId: string; item: CreateItemInput; status?: RecordStatus | null },
): Promise<{ item: Item; created: boolean }> {
  return db.transaction(async (tx) => {
    await requireMember(tx, actorId, input.communityId);
    const result = await upsertCatalogItem(tx, actorId, input.item);
    // The record before community_items: writeRecord's lock order.
    if (input.status) {
      const status = input.status;
      await writeRecord(tx, actorId, result.item.id, () => ({ kind: "status", status }), "record_status");
    }
    await showAddedItem(tx, actorId, result);
    return result;
  });
}
