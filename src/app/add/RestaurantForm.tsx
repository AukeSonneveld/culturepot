"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { addRestaurantAction, similarRestaurants } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import ui from "@/components/ui.module.css";
import type { RestaurantFormState } from "@/lib/action-state";
import type { RestaurantMatch } from "@/server/items";
import styles from "./add.module.css";

type Duplicate = Extract<RestaurantFormState, { duplicates: RestaurantMatch[] }>;

const HINT_DELAY_MS = 300;

/**
 * The hand-entered restaurant form. While you type a name it lists restaurants
 * already in the community with a similar name; on submit, an exact name match
 * needs an explicit "Add anyway".
 */
export function RestaurantForm({
  communityName,
  wantLabel,
  doneLabel,
}: {
  communityName: string;
  wantLabel: string;
  doneLabel: string;
}) {
  return (
    <ActionForm<RestaurantFormState>
      action={addRestaurantAction}
      className={styles.restaurant}
      renderError={(state) =>
        "duplicates" in state ? (
          <DuplicateWarning state={state} />
        ) : (
          <p role="alert" className={ui.error}>
            {state.error}
          </p>
        )
      }
    >
      <NameField communityName={communityName} />
      <label className={ui.field}>
        City
        <input className={ui.input} name="city" placeholder="Amsterdam" maxLength={100} />
      </label>
      <label className={ui.field}>
        Google Maps link (optional)
        <input
          className={ui.input}
          name="mapsUrl"
          type="url"
          placeholder="https://maps.app.goo.gl/…"
          pattern="https?://.+"
          maxLength={2000}
        />
      </label>
      <div className={styles.restaurantButtons}>
        <button type="submit" className={ui.btnPrimary}>
          Add restaurant
        </button>
        <button type="submit" name="status" value="want" className={ui.btnOutline}>
          Add · {wantLabel}
        </button>
        <button type="submit" name="status" value="done" className={ui.btnOutline}>
          Add · {doneLabel}
        </button>
      </div>
    </ActionForm>
  );
}

function NameField({ communityName }: { communityName: string }) {
  const [name, setName] = useState("");
  const [matches, setMatches] = useState<{ name: string; list: RestaurantMatch[] }>({ name: "", list: [] });
  const latest = useRef("");

  useEffect(() => {
    latest.current = name;
    if (name.trim().length < 2) return;
    const timer = setTimeout(async () => {
      const list = await similarRestaurants(name);
      // Ignore answers to names the field no longer has.
      if (latest.current === name) setMatches({ name, list });
    }, HINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [name]);

  const list = name.trim().length >= 2 && matches.name === name ? matches.list : [];
  return (
    <>
      <label className={ui.field}>
        Name
        <input
          className={ui.input}
          name="title"
          placeholder="e.g. Café de Klos"
          required
          maxLength={200}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <p className={styles.similar} aria-live="polite">
        Similar names already in {communityName}:{" "}
        {list.length === 0
          ? "none yet."
          : list.map((r, i) => (
              <span key={r.id}>
                {i > 0 && ", "}
                <Link href={`/items/${r.id}`}>{r.title}</Link>
                {r.city && ` (${r.city})`}
              </span>
            ))}
      </p>
    </>
  );
}

function DuplicateWarning({ state }: { state: Duplicate }) {
  return (
    <div role="alert" className={styles.duplicate}>
      <p>
        {state.error} Open it instead, or add yours anyway if it&apos;s a different place.
      </p>
      <ul>
        {state.duplicates.map((r) => (
          <li key={r.id}>
            <Link href={`/items/${r.id}`}>
              {r.title}
              {r.city && ` (${r.city})`} →
            </Link>
          </li>
        ))}
      </ul>
      <input type="hidden" name="confirmTitle" value={state.title} />
      <button type="submit" name="status" value={state.status} className={ui.btnOutline}>
        Add anyway
      </button>
    </div>
  );
}
