/** Pages of the web app and their URL hashes. */
export type Page = "summary" | "drill" | "kpis" | "scenarios" | "assistant" | "method";

export const PAGES: readonly { page: Page; label: string }[] = [
  { page: "summary", label: "Summary" },
  { page: "drill", label: "Drill-down" },
  { page: "kpis", label: "IT KPIs" },
  { page: "scenarios", label: "Scenarios" },
  { page: "assistant", label: "AI assistant" },
  { page: "method", label: "Methodology" },
];

/** The page named in the URL hash; other hashes (such as the skip link's) leave the page as it is. */
export function pageFromHash(current: Page = "summary"): Page {
  const h = location.hash;
  if (!h.startsWith("#/")) return current;
  return PAGES.find((p) => h.startsWith(`#/${p.page}`))?.page ?? current;
}
