/** Periods are "YYYY-MM" strings. */
export type Period = string;

export function addMonths(p: Period, n: number): Period {
  const [y, m] = p.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export function periodRange(from: Period, to: Period): Period[] {
  const out: Period[] = [];
  for (let p = from; p <= to; p = addMonths(p, 1)) out.push(p);
  return out;
}

export const monthOf = (p: Period): number => Number(p.slice(5, 7));
export const yearOf = (p: Period): number => Number(p.slice(0, 4));
