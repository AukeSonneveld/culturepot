// The home pages' sort, read from and written to the URL (?sort=new, ?sort=top&period=month).
import type { Sort } from "@/server/ranking";
import type { TopPeriod } from "@/server/rules";

export const TOP_PERIODS: readonly { id: TopPeriod; label: string }[] = [
  { id: "week", label: "this week" },
  { id: "month", label: "this month" },
  { id: "year", label: "this year" },
  { id: "all", label: "all time" },
];

/** Top without a period in the URL. */
export const DEFAULT_TOP_PERIOD: TopPeriod = "month";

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

/** The URL of `basePath` with this sort; Hot is the bare path. */
export function sortHref(basePath: string, sort: Sort): string {
  switch (sort.sort) {
    case "hot":
      return basePath;
    case "top":
      return `${basePath}?sort=top&period=${sort.period}`;
    default:
      return `${basePath}?sort=${sort.sort}`;
  }
}

export function topPeriodLabel(period: TopPeriod): string {
  return TOP_PERIODS.find((p) => p.id === period)?.label ?? period;
}
