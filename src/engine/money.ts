/** Money is stored as integer cents (minor units x 100) to avoid floating-point drift. */
export type Cents = number;

export const toCents = (amount: number): Cents => Math.round(amount * 100);

/** Format integer cents as a plain decimal string, e.g. -1234 -> "-12.34". */
export function formatCents(c: Cents): string {
  if (!Number.isInteger(c)) throw new Error(`Not integer cents: ${c}`);
  const sign = c < 0 ? "-" : "";
  const abs = Math.abs(c);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Translate local-currency cents to USD cents. `rate` is local currency units per 1 USD. */
export const toUsd = (lc: Cents, rate: number): Cents => Math.round(lc / rate);

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
