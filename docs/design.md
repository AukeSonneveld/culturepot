# The Culture Pot: design

A site where a group of people (first: Breeze colleagues) share what they watched, read and ate, and what they want to try. Recommendations from people you know instead of random lists from the internet.

Visual mockups: https://claude.ai/artifact/NEySuYFxGeusPLdniXqbKz

## Concepts

### Items

- An item is one movie, series, book or restaurant. The catalog is **shared across all communities**: "Dune: Part Two" exists once.
- The first person to add an item creates it.
- **Movies and series** are added by searching TMDB; **books** by searching Open Library. The external source and ID are stored on the item (`source`, `external_id`), unique together, so the same film can't be added twice. Title, year, poster, description and creator (director/author) are copied from the source.
- A series is one item for the whole show, not one per season. A book is one item per work, not per edition.
- **Restaurants** are entered by hand: name, city, optional Google Maps link. Whoever added a restaurant can edit it. Google Places lookup comes later.
- Categories are defined in code, not in the app. Each has its own labels:

| Category | Want label | Done label | Source |
|---|---|---|---|
| Movies | Want to watch | Watched | TMDB |
| Series | Want to watch | Watched | TMDB |
| Books | Want to read | Read | Open Library |
| Restaurants | Want to go | Been | by hand |

New categories are added by PR.

### Your record of an item

Each person has at most one record per item. It belongs to the person, not to a community, and shows in every community they're in.

- **Status:** `want` or `done`. Adding an item to your record without anything else is fine ("I watched this").
- **Reaction:** optional `like` or `dislike`. Setting one implies status `done`.
- **Rating:** optional, half stars from ½ to 5, stored as an integer 1–10. Setting one implies status `done`.
- Switching back to `want` clears reaction and rating.
- Everything is optional and editable; you can clear your record.
- Records are not anonymous: community members can see who liked, disliked, rated or wants to try an item.

### Communities

- Access comes from membership of a community, not from the email domain alone.
- **v1 shows one community, Breeze**, but the data model has communities from the start (`communities`, `memberships`, and `community_id` on comments and on community item activity).
- Signing in with your Breeze Google Workspace account (a `@breeze.social` address) makes you a Breeze member automatically. A personal Google account with a `@breeze.social` address can't sign in. Other addresses get a "no access yet" page.
- An item appears in a community once a member of that community has added it or has a record of it.
- Each community has admins. Admins can delete any comment, remove members, and make others admin. The first admin of Breeze is Auke.
- An admin deleting an item removes it from that community (with its comments there); the shared item and people's records stay. A member adding it again brings it back.
- A removed member's membership is marked removed, not deleted, so auto-join skips them. Their comments stay visible; their records stop counting in that community.
- Later (not v1): invite links, creating communities, switching between them.

### Comments

- Comments belong to one community: each item has one page per community, showing that community's members' ratings, likes and comments.
- One level of replies (like YouTube): a reply can't be replied to.
- Next to the author's name, a badge shows their record of the item, e.g. "watched · liked · ★★★★½".
- You can edit and delete your own comments. A deleted comment that has replies shows as "[deleted]"; one without replies disappears.

### Activity log

Every action (added item, status change, like/dislike, rating, comment) is written to an append-only activity log with a timestamp, from day one. The activity feed (first addition after v1) will read from it.

## Ranking

Per community, counting only that community's members. Available for All and for each category.

- **New:** when the item first appeared in this community.
- **Top (past week / past month / past year / all time; past year unless you pick another):** likes minus dislikes, counting only reactions made within the period. The periods are the last 7, 30 and 365 days, not calendar weeks, months or years.
- **Hot:** likes that fade over time. Each reaction by a member counts +1 (like) or −1 (dislike), multiplied by `0.5 ^ (age_hours / 72)` (half-life 3 days, a constant to tune). Sum per item; ties, including items with no reactions, go newest first (when the item appeared in the community). Hot is the default tab.
- **Best rated:** average rating, only items with at least 3 ratings.

## Pages

1. **Home**: All, plus one home per category. Each has the four sort tabs, in this order: Hot (default), New, Top ▾, Best rated. Rows show poster, title, year, community average rating and count, likes, dislikes, want count, comment count, and your own status; items you have no record of get a quick "+ Want to …" button. No search box in v1.
2. **Item page**: details and poster, community average rating, like/dislike counts and want count (each clickable to see who), your status / like / rating controls, and the comment threads.
3. **Add item**: choose a category first (on a category home, the category is already chosen); search TMDB / Open Library, or fill in the restaurant form. A result that already exists links to its page instead of adding it again.
4. **Profile**: a member's "done" and "want to" lists with their ratings and likes; your own profile is your watchlist.
5. **Admin**: member list with remove and make-admin.

Works on phone browsers; no separate app. The footer credits TMDB as its API terms require.

## Look

Breeze's design system with a slightly different vibe: wine (`#29061B`) header, Fraunces (free, OFL) in place of Breeze's Apris, whose licence doesn't allow a public repo, for the logo and page titles, DM Sans for everything else, the orange (`#FF5F3F`) press-down button (`box-shadow: 0 4px 0 0 #C4371F`) for "Add", on a cool lavender-tinted ground (`#F5F4FA`) with white cards. Lavender (`#E5E4F3`) chips for your own status. Simple and functional; inspired by Reddit's ranked lists and Letterboxd / Goodreads' posters and stars. See the mockups for exact layouts.

## Tech

- **Next.js** (App Router, TypeScript), **Neon Postgres**, **Drizzle** for schema and migrations, **Auth.js** with Google sign-in. Hosted on **Vercel's free plan**.
- The Google login client is created in Auke's personal Google Cloud account.
- Public repo `culturepot` on Auke's personal GitHub. `main` is protected: changes go through PRs; CI (type check, lint, Vitest tests) must pass; 1 approval from anyone. Vercel gives each PR a preview link; merging to `main` deploys. Schema changes ship as Drizzle migrations in the PR and run on deploy.
- Secrets live in Vercel's environment settings, never in the repo.

## After v1

1. Activity feed.
2. Google Places for restaurants.

Later ideas: invites and more communities, notifications, more categories, a nicer "who rated what" view, search, tags.
