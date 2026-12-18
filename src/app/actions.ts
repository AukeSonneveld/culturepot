"use server";
// Every action re-checks the viewer (session + active membership) and leaves
// permissions and community scoping to the domain layer; nothing from the client
// is trusted.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEV_LOGIN_PROVIDER, signIn, signOut } from "@/auth";
import { getDb } from "@/db";
import type { Category } from "@/db/schema";
import { type ActionState, type RestaurantFormState, userErrorMessage } from "@/lib/action-state";
import { getCategory } from "@/lib/categories";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { addComment, deleteComment, editComment } from "@/server/comments";
import { InvalidError } from "@/server/errors";
import { getExternalClient } from "@/server/external";
import { type RestaurantMatch, editRestaurant, findRestaurantsByName, removeItemFromCommunity } from "@/server/items";
import { makeAdmin, removeMember } from "@/server/memberships";
import { addItem, clearRecord, getRecord, setRating, setReaction, setStatus } from "@/server/records";
import { RESTAURANT_MAX_LENGTH, parseId } from "@/server/rules";
import { type Viewer, getViewer } from "@/server/viewer";

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/** A UUID field; NotFoundError (shown inline) for anything else. */
const id = (formData: FormData, key: string) => parseId(text(formData, key));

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

/** The item a form is about, in the viewer's community. */
const recordTarget = (viewer: Viewer, formData: FormData) => ({
  communityId: viewer.community.id,
  itemId: id(formData, "itemId"),
});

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
    const target = recordTarget(viewer, formData);
    if (!(await getRecord(db, viewer.user.id, target.itemId))) {
      await setStatus(db, viewer.user.id, { ...target, status: "want" });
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
    const target = recordTarget(viewer, formData);
    const actor = viewer.user.id;
    const op = text(formData, "op");
    const current = await getRecord(db, actor, target.itemId);

    if (op === "want" || op === "done") {
      await setStatus(db, actor, { ...target, status: op });
    } else if (op === "like" || op === "dislike") {
      await setReaction(db, actor, { ...target, reaction: current?.reaction === op ? null : op });
    } else if (op.startsWith("rate:")) {
      const rating = Number(op.slice("rate:".length));
      await setRating(db, actor, { ...target, rating: current?.rating === rating ? null : rating });
    } else if (op === "clear") {
      await clearRecord(db, actor, target);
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
      itemId: id(formData, "itemId"),
      body: text(formData, "body"),
      parentId: text(formData, "parentId") ? id(formData, "parentId") : null,
    });
    refresh();
  });
}

export async function editCommentAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await editComment(getDb(), viewer.user.id, {
      commentId: id(formData, "commentId"),
      body: text(formData, "body"),
    });
    refresh();
  });
}

export async function deleteCommentAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await deleteComment(getDb(), viewer.user.id, { commentId: id(formData, "commentId") });
    refresh();
  });
}

// ---------------------------------------------------------------------------
// Items

export async function removeItemAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  const removed: { category?: Category } = {};
  const result = await attempt(async () => {
    const { category } = await removeItemFromCommunity(getDb(), viewer.user.id, recordTarget(viewer, formData));
    removed.category = category;
    refresh();
  });
  if (removed.category) redirect(`/${getCategory(removed.category).slug}`);
  return result;
}

export async function editRestaurantAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await editRestaurant(getDb(), viewer.user.id, recordTarget(viewer, formData), {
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
    const { item } = await addItem(getDb(), viewer.user.id, {
      communityId: viewer.community.id,
      item: details,
      status: statusFrom(formData),
    });
    added.itemId = item.id;
    refresh();
  });
  if (added.itemId) redirect(`/items/${added.itemId}`);
  return result;
}

/** Restaurants in the viewer's community with a similar name, for the hint under the name field. */
export async function similarRestaurants(name: unknown): Promise<RestaurantMatch[]> {
  const viewer = await getViewer();
  if (typeof name !== "string" || name.trim().length < 2) return [];
  return findRestaurantsByName(getDb(), viewer.community.id, name.slice(0, RESTAURANT_MAX_LENGTH.title));
}

/**
 * Adds a restaurant, unless one with the same name (case-insensitive) is already in
 * the community: then it returns those, and the form asks to "Add anyway", which
 * sends the confirmed name back as `confirmTitle`.
 */
export async function addRestaurantAction(
  _state: RestaurantFormState,
  formData: FormData,
): Promise<RestaurantFormState> {
  const viewer = await getViewer();
  const title = text(formData, "title");
  const status = statusFrom(formData);
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!sameName(text(formData, "confirmTitle"), title)) {
    const duplicates = (await findRestaurantsByName(getDb(), viewer.community.id, title)).filter((r) => r.exact);
    if (duplicates.length > 0) {
      return {
        ok: false,
        error: `“${duplicates[0].title}” is already in ${viewer.community.name}.`,
        duplicates,
        title,
        status: status ?? "",
      };
    }
  }

  const added: { itemId?: string } = {};
  const result = await attempt(async () => {
    const { item } = await addItem(getDb(), viewer.user.id, {
      communityId: viewer.community.id,
      item: {
        category: "restaurant",
        title,
        city: text(formData, "city"),
        mapsUrl: text(formData, "mapsUrl"),
      },
      status,
    });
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
    await removeMember(getDb(), viewer.user.id, { communityId: viewer.community.id, userId: parseId(userId) });
    refresh();
  });
  if (result?.ok && userId === viewer.user.id) redirect("/no-access");
  return result;
}

export async function makeAdminAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  return attempt(async () => {
    await makeAdmin(getDb(), viewer.user.id, { communityId: viewer.community.id, userId: id(formData, "userId") });
    refresh();
  });
}
