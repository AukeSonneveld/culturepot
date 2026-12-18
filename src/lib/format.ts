// Pure display helpers shared by pages; unit-tested.
import type { Category, Reaction, RecordStatus } from "@/db/schema";
import { getCategory } from "./categories";

/** Stored rating (1–10 half stars) to stars (0.5–5). */
export function ratingToStars(rating: number): number {
  return rating / 2;
}

/** A community average on the 1–10 scale as stars with one decimal, e.g. 8.6 → "4.3". */
export function formatAverage(avg: number | null): string | null {
  if (avg === null || Number.isNaN(avg)) return null;
  return ratingToStars(avg).toFixed(1);
}

/** A single rating as star glyphs, e.g. 9 → "★★★★½", 1 → "½". */
export function starGlyphs(rating: number): string {
  const full = Math.floor(rating / 2);
  return "★".repeat(full) + (rating % 2 === 1 ? "½" : "");
}

/** A rating as text for the rating control, e.g. 9 → "4½ ★", 1 → "½ ★". */
export function ratingText(rating: number | null): string {
  if (!rating) return "Not rated";
  const full = Math.floor(rating / 2);
  const half = rating % 2 === 1 ? "½" : "";
  return `${full > 0 ? full : ""}${half} ★`;
}

/** Accessible name for a half-star button, e.g. 9 → "4.5 stars", 2 → "1 star". */
export function starsAriaLabel(rating: number): string {
  const stars = ratingToStars(rating);
  return `${stars} ${stars === 1 ? "star" : "stars"}`;
}

export type RecordSummary = { status: RecordStatus; reaction: Reaction | null; rating: number | null };

/**
 * A person's record as one label, e.g. "Watched · liked · ★★★★½" or "Want to read".
 * `lowercase` gives the comment badge form ("watched · liked · ★★★★½").
 */
export function recordLabel(
  category: Category,
  record: RecordSummary,
  options: { lowercase?: boolean } = {},
): string {
  const config = getCategory(category);
  const status = record.status === "want" ? config.wantLabel : config.doneLabel;
  const parts = [options.lowercase ? status.toLowerCase() : status];
  if (record.reaction) parts.push(record.reaction === "like" ? "liked" : "disliked");
  if (record.rating) parts.push(starGlyphs(record.rating));
  return parts.join(" · ");
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Up to two initials, e.g. "Anna de Vries" → "AV", "Chloé" → "C". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 weeks ago", "yesterday", "just now". */
export function timeAgo(date: Date, now: Date = new Date()): string {
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.trunc(seconds / size), unit);
  }
  return "just now";
}

/** "December 2026". */
export function monthYear(date: Date): string {
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });
}

/** "18 Dec 2026". */
export function shortDate(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Amsterdam",
  });
}

// Poster placeholder tiles, as in the mockups: background and text color pairs.
const PLACEHOLDER_COLORS: readonly [string, string][] = [
  ["#29061B", "#FDE4D6"],
  ["#CCC9E6", "#29061B"],
  ["#FF5F3F", "#29061B"],
  ["#7F6A76", "#FFFFFF"],
  ["#FDE4D6", "#29061B"],
  ["#BFD9F7", "#29061B"],
  ["#543849", "#FDE4D6"],
  ["#ACDFB7", "#29061B"],
];

/** A stable placeholder color pair for an item without a poster. */
export function placeholderColors(key: string): { background: string; color: string } {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  const [background, color] = PLACEHOLDER_COLORS[Math.abs(hash) % PLACEHOLDER_COLORS.length];
  return { background, color };
}
