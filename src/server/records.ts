import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import {
  type ActivityType,
  type ItemRecord,
  type Reaction,
  type RecordStatus,
  items,
  records,
} from "@/db/schema";
import { logActivity } from "./activity";
import { NotFoundError } from "./errors";
import { ensureCommunityItems } from "./items";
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

async function changeRecord(
  db: Db,
  actorId: string,
  itemId: string,
  change: RecordChange,
  type: ActivityType,
): Promise<ItemRecord | null> {
  return db.transaction(async (tx) => {
    const [item] = await tx.select({ id: items.id }).from(items).where(eq(items.id, itemId));
    if (!item) throw new NotFoundError("Item not found");

    const [current] = await tx
      .select()
      .from(records)
      .where(and(eq(records.userId, actorId), eq(records.itemId, itemId)))
      .for("update");
    const now = new Date();
    const next = applyRecordChange(current ?? null, change, now);
    if (!next || isSameRecord(current ?? null, next)) return current ?? null;

    const [saved] = current
      ? await tx.update(records).set({ ...next, updatedAt: now }).where(eq(records.id, current.id)).returning()
      : await tx
          .insert(records)
          .values({ ...next, userId: actorId, itemId, createdAt: now, updatedAt: now })
          .returning();

    await logActivity(tx, {
      actorId,
      type,
      itemId,
      data: { before: snapshot(current ?? null), after: snapshot(next) },
    });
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
    return saved;
  });
}

/** Want / done. Switching to want clears reaction and rating. */
export function setStatus(
  db: Db,
  actorId: string,
  input: { itemId: string; status: RecordStatus },
): Promise<ItemRecord | null> {
  return changeRecord(db, actorId, input.itemId, { kind: "status", status: input.status }, "record_status");
}

/** Like / dislike / null to clear. A reaction implies status done. */
export function setReaction(
  db: Db,
  actorId: string,
  input: { itemId: string; reaction: Reaction | null },
): Promise<ItemRecord | null> {
  return changeRecord(
    db,
    actorId,
    input.itemId,
    { kind: "reaction", reaction: input.reaction },
    "record_reaction",
  );
}

/** Rating 1–10 (half stars) or null to clear. A rating implies status done. */
export function setRating(
  db: Db,
  actorId: string,
  input: { itemId: string; rating: number | null },
): Promise<ItemRecord | null> {
  return changeRecord(db, actorId, input.itemId, { kind: "rating", rating: input.rating }, "record_rating");
}

/** Deletes the actor's record of the item; no-op if there is none. */
export async function clearRecord(db: Db, actorId: string, input: { itemId: string }): Promise<void> {
  await db.transaction(async (tx) => {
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
