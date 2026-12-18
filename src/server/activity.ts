import type { Db } from "@/db";
import { type ActivityType, activityLog } from "@/db/schema";

export type ActivityEntry = {
  actorId: string;
  type: ActivityType;
  communityId?: string | null;
  itemId?: string | null;
  data?: Record<string, unknown>;
};

/** Appends to the activity log. The log is append-only: nothing updates or deletes rows. */
export async function logActivity(db: Db, entries: ActivityEntry | ActivityEntry[]): Promise<void> {
  const rows = Array.isArray(entries) ? entries : [entries];
  if (rows.length === 0) return;
  await db.insert(activityLog).values(
    rows.map((e) => ({
      actorId: e.actorId,
      type: e.type,
      communityId: e.communityId ?? null,
      itemId: e.itemId ?? null,
      data: e.data ?? {},
    })),
  );
}
