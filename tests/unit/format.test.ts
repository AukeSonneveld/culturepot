import { describe, expect, it } from "vitest";
import { isDemoEmail, isDevLoginEnabled } from "@/lib/dev-login";
import {
  formatAverage,
  initials,
  placeholderColors,
  pluralize,
  ratingText,
  ratingToStars,
  recordLabel,
  starGlyphs,
  starsAriaLabel,
  timeAgo,
} from "@/lib/format";
import { DEFAULT_TOP_PERIOD, TOP_PERIODS, parsePage, parseSort, sortHref, topPeriodLabel } from "@/lib/sort";

describe("rating display", () => {
  it("converts the stored 1–10 scale to half stars", () => {
    expect(ratingToStars(1)).toBe(0.5);
    expect(ratingToStars(9)).toBe(4.5);
    expect(ratingToStars(10)).toBe(5);
  });

  it("shows a community average as stars with one decimal", () => {
    expect(formatAverage(8.6)).toBe("4.3");
    expect(formatAverage(10)).toBe("5.0");
    expect(formatAverage(7.25)).toBe("3.6"); // 3.625
    expect(formatAverage(null)).toBeNull();
  });

  it("draws a rating as star glyphs", () => {
    expect(starGlyphs(9)).toBe("★★★★½");
    expect(starGlyphs(10)).toBe("★★★★★");
    expect(starGlyphs(1)).toBe("½");
    expect(starGlyphs(6)).toBe("★★★");
  });

  it("labels the rating control", () => {
    expect(ratingText(null)).toBe("Not rated");
    expect(ratingText(9)).toBe("4½ ★");
    expect(ratingText(1)).toBe("½ ★");
    expect(ratingText(8)).toBe("4 ★");
    expect(starsAriaLabel(9)).toBe("4.5 stars");
    expect(starsAriaLabel(2)).toBe("1 star");
    expect(starsAriaLabel(1)).toBe("0.5 stars");
  });
});

describe("recordLabel", () => {
  it("uses the category's labels", () => {
    expect(recordLabel("movie", { status: "want", reaction: null, rating: null })).toBe("Want to watch");
    expect(recordLabel("book", { status: "want", reaction: null, rating: null })).toBe("Want to read");
    expect(recordLabel("restaurant", { status: "done", reaction: null, rating: null })).toBe("Been");
  });

  it("adds reaction and stars", () => {
    expect(recordLabel("movie", { status: "done", reaction: null, rating: 9 })).toBe("Watched · ★★★★½");
    expect(recordLabel("movie", { status: "done", reaction: "dislike", rating: null })).toBe("Watched · disliked");
    expect(recordLabel("series", { status: "done", reaction: "like", rating: 9 }, { lowercase: true })).toBe(
      "watched · liked · ★★★★½",
    );
  });
});

describe("small helpers", () => {
  it("pluralizes", () => {
    expect(pluralize(1, "rating")).toBe("1 rating");
    expect(pluralize(0, "rating")).toBe("0 ratings");
    expect(pluralize(2, "reply", "replies")).toBe("2 replies");
  });

  it("makes initials", () => {
    expect(initials("Anna de Vries")).toBe("AV");
    expect(initials("chloé")).toBe("C");
    expect(initials("  ")).toBe("?");
  });

  it("says how long ago", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    expect(timeAgo(new Date("2026-12-18T11:59:30Z"), now)).toBe("just now");
    expect(timeAgo(new Date("2026-12-18T09:00:00Z"), now)).toBe("3 hours ago");
    expect(timeAgo(new Date("2026-12-17T12:00:00Z"), now)).toBe("yesterday");
    expect(timeAgo(new Date("2026-11-27T12:00:00Z"), now)).toBe("3 weeks ago");
    expect(timeAgo(new Date("2025-12-01T12:00:00Z"), now)).toBe("last year");
  });

  it("picks a stable placeholder color", () => {
    expect(placeholderColors("Dune")).toEqual(placeholderColors("Dune"));
    expect(placeholderColors("Dune").background).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("sort in the URL", () => {
  it("parses, defaulting to Hot", () => {
    expect(parseSort({})).toEqual({ sort: "hot" });
    expect(parseSort({ sort: "nonsense" })).toEqual({ sort: "hot" });
    expect(parseSort({ sort: "new" })).toEqual({ sort: "new" });
    expect(parseSort({ sort: "best" })).toEqual({ sort: "best" });
    expect(parseSort({ sort: "top", period: "year" })).toEqual({ sort: "top", period: "year" });
    expect(parseSort({ sort: "top", period: "decade" })).toEqual({ sort: "top", period: DEFAULT_TOP_PERIOD });
    expect(parseSort({ sort: "top" })).toEqual({ sort: "top", period: "year" });
    expect(DEFAULT_TOP_PERIOD).toBe("year");
    expect(parseSort({ sort: ["new", "best"] })).toEqual({ sort: "new" });
  });

  it("round-trips through hrefs", () => {
    for (const sort of [
      { sort: "hot" },
      { sort: "new" },
      { sort: "best" },
      { sort: "top", period: "week" },
      { sort: "top", period: "all" },
    ] as const) {
      const href = sortHref("/movies", sort);
      const params = Object.fromEntries(new URL(href, "http://x").searchParams);
      expect(parseSort(params)).toEqual(sort);
    }
    expect(sortHref("/movies", { sort: "hot" })).toBe("/movies");
    expect(sortHref("/", { sort: "top", period: "month" })).toBe("/?sort=top&period=month");
  });

  it("labels the Top periods as rolling windows, past year by default", () => {
    expect(TOP_PERIODS.map((p) => p.label)).toEqual(["past week", "past month", "past year", "all time"]);
    expect(topPeriodLabel(DEFAULT_TOP_PERIOD)).toBe("past year");
  });

  it("keeps the sort in page links", () => {
    expect(sortHref("/movies", { sort: "hot" }, 2)).toBe("/movies?page=2");
    expect(sortHref("/", { sort: "top", period: "week" }, 3)).toBe("/?sort=top&period=week&page=3");
    expect(sortHref("/books", { sort: "new" }, 1)).toBe("/books?sort=new");
  });

  it("parses the page, defaulting to 1", () => {
    expect(parsePage({})).toBe(1);
    expect(parsePage({ page: "3" })).toBe(3);
    for (const page of ["0", "-1", "2.5", "abc", "99999999"]) expect(parsePage({ page })).toBe(1);
    expect(parsePage({ page: ["2", "5"] })).toBe(2);
  });
});

describe("dev login gating", () => {
  it("is on only outside production with AUTH_DEV_LOGIN=1", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "1" })).toBe(true);
    expect(isDevLoginEnabled({ NODE_ENV: "test", AUTH_DEV_LOGIN: "1" })).toBe(true);
    expect(isDevLoginEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "true" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "0" })).toBe(false);
  });

  it("can never be on in production", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "production", AUTH_DEV_LOGIN: "1" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "production" })).toBe(false);
  });

  it("only accepts demo emails", () => {
    expect(isDemoEmail("demo-anna@breeze.social")).toBe(true);
    expect(isDemoEmail("Demo-Bram@Breeze.Social")).toBe(true);
    expect(isDemoEmail("auke@breeze.social")).toBe(false);
    expect(isDemoEmail("demo-anna@breeze.social.evil.com x")).toBe(false);
  });
});
