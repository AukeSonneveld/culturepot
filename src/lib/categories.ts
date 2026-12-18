import type { Category, Source } from "@/db/schema";

export type CategoryConfig = {
  id: Category;
  /** URL segment, e.g. /movies. */
  slug: string;
  label: string;
  /** One item, e.g. "Movie". */
  noun: string;
  /** Call to action on the add page / buttons, e.g. "Add a movie". */
  singular: string;
  wantLabel: string;
  doneLabel: string;
  source: Source;
};

// New categories are added by PR (see docs/design.md).
export const CATEGORIES: readonly CategoryConfig[] = [
  {
    id: "movie",
    slug: "movies",
    noun: "Movie",
    label: "Movies",
    singular: "Add a movie",
    wantLabel: "Want to watch",
    doneLabel: "Watched",
    source: "tmdb",
  },
  {
    id: "series",
    slug: "series",
    noun: "Series",
    label: "Series",
    singular: "Add a series",
    wantLabel: "Want to watch",
    doneLabel: "Watched",
    source: "tmdb",
  },
  {
    id: "book",
    slug: "books",
    noun: "Book",
    label: "Books",
    singular: "Add a book",
    wantLabel: "Want to read",
    doneLabel: "Read",
    source: "openlibrary",
  },
  {
    id: "restaurant",
    slug: "restaurants",
    noun: "Restaurant",
    label: "Restaurants",
    singular: "Add a restaurant",
    wantLabel: "Want to go",
    doneLabel: "Been",
    source: "manual",
  },
];

export function getCategory(id: Category): CategoryConfig {
  const category = CATEGORIES.find((c) => c.id === id);
  if (!category) throw new Error(`Unknown category: ${id}`);
  return category;
}

export function getCategoryBySlug(slug: string): CategoryConfig | undefined {
  return CATEGORIES.find((c) => c.slug === slug);
}
