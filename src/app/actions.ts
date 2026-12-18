"use server";
// Every action re-checks the viewer (session + active membership) and leaves
// permissions to the domain layer; nothing from the client is trusted.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEV_LOGIN_PROVIDER, signIn, signOut } from "@/auth";
import { getDb } from "@/db";
import type { Category } from "@/db/schema";
import { type ActionState, userErrorMessage } from "@/lib/action-state";
import { getCategory } from "@/lib/categories";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { addComment, deleteComment, editComment } from "@/server/comments";
import { InvalidError, NotFoundError } from "@/server/errors";
import { getExternalClient } from "@/server/external";
import { createItem, editRestaurant, getItemInCommunity, removeItemFromCommunity } from "@/server/items";
import { makeAdmin, removeMember } from "@/server/memberships";
import { clearRecord, getRecord, setRating, setReaction, setStatus } from "@/server/records";
import { type Viewer, getViewer } from "@/server/viewer";

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/** Runs a mutation, turning expected errors into a message for the form. */
async function attempt(fn: () => Promise<void>): Promise<ActionState> {
  try {
    await fn();
    return { ok: true };
  } catch (error) {
    const message = userErrorMessage(error);
    if (message === null) throw error;
    return { ok: false, error: message };
  }
}

function refresh() {
  revalidatePath("/", "layout");
}

/** The item, if it shows in the viewer's community. */
async function requireItem(viewer: Viewer, itemId: string) {
  const item = itemId ? await getItemInCommunity(getDb(), itemId, viewer.community.id) : null;
  if (!item) throw new NotFoundError(`This isn't in ${viewer.community.name} (anymore).`);
  return item;
}

// ---------------------------------------------------------------------------
// Sign in / out

export async function signInWithGoogle() {
  await signIn("google", { redirectTo: "/" });
}

export async function signInAsDemoUser(formData: FormData) {
  if (!isDevLoginEnabled()) throw new Error("Demo sign-in is off");
  await signIn(DEV_LOGIN_PROVIDER, { email: text(formData, "email"), redirectTo: "/" });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/signin" });
}

// ---------------------------------------------------------------------------
// Records

/** "+ Want to …" on a home row. Only creates a record; never downgrades an existing one. */
export async function quickWant(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    const db = getDb();
    const item = await requireItem(viewer, text(formData, "itemId"));
    if (!(await getRecord(db, viewer.user.id, item.id))) {
      await setStatus(db, viewer.user.id, { itemId: item.id, status: "want" });
    }
    refresh();
  });
}

/**
 * The item page's controls. `op` is the pressed button: want, done, like,
 * dislike, clear or rate:N. Pressing the current like, dislike or rating clears it.
 */
export async function changeRecord(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    const db = getDb();
    const item = await requireItem(viewer, text(formData, "itemId"));
    const actor = viewer.user.id;
    const op = text(formData, "op");
    const current = await getRecord(db, actor, item.id);

    if (op === "want" || op === "done") {
      await setStatus(db, actor, { itemId: item.id, status: op });
    } else if (op === "like" || op === "dislike") {
      await setReaction(db, actor, { itemId: item.id, reaction: current?.reaction === op ? null : op });
    } else if (op.startsWith("rate:")) {
      const rating = Number(op.slice("rate:".length));
      await setRating(db, actor, { itemId: item.id, rating: current?.rating === rating ? null : rating });
    } else if (op === "clear") {
      await clearRecord(db, actor, { itemId: item.id });
    } else {
      throw new InvalidError("Unknown change");
    }
    refresh();
  });
}

// ---------------------------------------------------------------------------
// Comments

export async function addCommentAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await addComment(getDb(), viewer.user.id, {
      communityId: viewer.community.id,
      itemId: text(formData, "itemId"),
      body: text(formData, "body"),
      parentId: text(formData, "parentId") || null,
    });
    refresh();
  });
}

export async function editCommentAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await editComment(getDb(), viewer.user.id, {
      commentId: text(formData, "commentId"),
      body: text(formData, "body"),
    });
    refresh();
  });
}

export async function deleteCommentAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await deleteComment(getDb(), viewer.user.id, { commentId: text(formData, "commentId") });
    refresh();
  });
}

// ---------------------------------------------------------------------------
// Items

export async function removeItemAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  const removed: { category?: Category } = {};
  const result = await attempt(async () => {
    const item = await requireItem(viewer, text(formData, "itemId"));
    await removeItemFromCommunity(getDb(), viewer.user.id, { communityId: viewer.community.id, itemId: item.id });
    removed.category = item.category;
    refresh();
  });
  if (removed.category) redirect(`/${getCategory(removed.category).slug}`);
  return result;
}

export async function editRestaurantAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    const item = await requireItem(viewer, text(formData, "itemId"));
    await editRestaurant(getDb(), viewer.user.id, item.id, {
      title: text(formData, "title"),
      city: text(formData, "city"),
      mapsUrl: text(formData, "mapsUrl"),
      description: text(formData, "description"),
    });
    refresh();
  });
}

const statusFrom = (formData: FormData) => {
  const status = text(formData, "status");
  return status === "want" || status === "done" ? status : null;
};

/** Adds a TMDB / Open Library result (details fetched here, not taken from the form), then opens it. */
export async function addExternalItemAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  const added: { itemId?: string } = {};
  const result = await attempt(async () => {
    const category = text(formData, "category");
    if (category !== "movie" && category !== "series" && category !== "book") {
      throw new InvalidError("Pick a movie, series or book");
    }
    const details = await getExternalClient(category).getDetails(category, text(formData, "externalId"));
    const db = getDb();
    const { item } = await createItem(db, viewer.user.id, details);
    const status = statusFrom(formData);
    if (status) await setStatus(db, viewer.user.id, { itemId: item.id, status });
    added.itemId = item.id;
    refresh();
  });
  if (added.itemId) redirect(`/items/${added.itemId}`);
  return result;
}

export async function addRestaurantAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  const added: { itemId?: string } = {};
  const result = await attempt(async () => {
    const db = getDb();
    const { item } = await createItem(db, viewer.user.id, {
      category: "restaurant",
      title: text(formData, "title"),
      city: text(formData, "city"),
      mapsUrl: text(formData, "mapsUrl"),
    });
    const status = statusFrom(formData);
    if (status) await setStatus(db, viewer.user.id, { itemId: item.id, status });
    added.itemId = item.id;
    refresh();
  });
  if (added.itemId) redirect(`/items/${added.itemId}`);
  return result;
}

// ---------------------------------------------------------------------------
// Admin

export async function removeMemberAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  const userId = text(formData, "userId");
  const result = await attempt(async () => {
    await removeMember(getDb(), viewer.user.id, { communityId: viewer.community.id, userId });
    refresh();
  });
  if (result?.ok && userId === viewer.user.id) redirect("/no-access");
  return result;
}

export async function makeAdminAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await makeAdmin(getDb(), viewer.user.id, { communityId: viewer.community.id, userId: text(formData, "userId") });
    refresh();
  });
}
