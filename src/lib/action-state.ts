import { isExternalError } from "@/server/external/types";
import { isDomainError } from "@/server/errors";
import type { RestaurantMatch } from "@/server/items";

/** What a server action used with useActionState returns. */
export type ActionState = { ok: true } | { ok: false; error: string } | null;

/** The restaurant form's state: a failure may list restaurants with the same name, to confirm first. */
export type RestaurantFormState =
  | ActionState
  | { ok: false; error: string; duplicates: RestaurantMatch[]; title: string; status: string };

/**
 * A user-facing message for errors the UI expects (domain rules, external
 * search), or null for anything else, which should surface as a real error.
 */
export function userErrorMessage(error: unknown): string | null {
  if (isExternalError(error)) return error.message;
  if (!isDomainError(error)) return null;
  switch (error.code) {
    case "not_member":
      return "You're not a member of this community (anymore).";
    case "forbidden":
    case "invalid":
    case "not_found":
      // Domain messages are written for people, e.g. "The last admin cannot be removed".
      return error.message;
  }
}
