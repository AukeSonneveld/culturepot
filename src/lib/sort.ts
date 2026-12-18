// The home pages' sort and page, read from and written to the URL (?sort=new, ?sort=top&period=month&page=2).
import type { Sort } from "@/server/ranking";
import type { TopPeriod } from "@/server/rules";

/** Rolling windows (see PERIOD_DAYS), so "past", not "this". */
export const TOP_PERIODS: readonly { id: TopPeriod; label: string }[] = [
  { id: "week", label: "past week" },
  { id: "month", label: "past month" },
  { id: "year", label: "past year" },
  { id: "all", label: "all time" },
];

/** Top without a period in the URL. */
export const DEFAULT_TOP_PERIOD: TopPeriod = "year";

type SearchParamValue = string | string[] | undefined;

const first = (value: SearchParamValue) => (Array.isArray(value) ? value[0] : value);

/** Unknown or missing values fall back to Hot (and the default Top period). */
export function parseSort(params: { sort?: SearchParamValue; period?: SearchParamValue }): Sort {
  switch (first(params.sort)) {
    case "new":
      return { sort: "new" };
    case "best":
      return { sort: "best" };
    case "top": {
      const period = first(params.period);
      const known = TOP_PERIODS.find((p) => p.id === period);
      return { sort: "top", period: known ? known.id : DEFAULT_TOP_PERIOD };
    }
    default:
      return { sort: "hot" };
  }
}

/** Rows per home page. */
export const HOME_PAGE_SIZE = 50;

/** 1-based; anything missing or invalid is page 1. */
export function parsePage(params: { page?: SearchParamValue }): number {
  const page = Number(first(params.page));
  return Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1;
}

/** The URL of `basePath` with this sort and page; Hot on page 1 is the bare path. */
export function sortHref(basePath: string, sort: Sort, page = 1): string {
  const params = new URLSearchParams();
  if (sort.sort !== "hot") params.set("sort", sort.sort);
  if (sort.sort === "top") params.set("period", sort.period);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function topPeriodLabel(period: TopPeriod): string {
  return TOP_PERIODS.find((p) => p.id === period)?.label ?? period;
}
