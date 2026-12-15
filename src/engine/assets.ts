/**
 * Phase 2: the asset side of IT cost.
 *
 * - Hardware register: an annual refresh each January, depreciated straight line over 36 months.
 *   The source GL's hardware depreciation (account 6800) is derived from this register.
 * - IGCS (internally generated computer software, IAS 38): development-phase cost of flagged
 *   portfolios is capitalized from the reconciled actuals, using time-tracking shares, and amortized
 *   from the month the software is available for use. Impairments follow IAS 36.
 *
 * All asset amounts are kept in the entity's local currency (integer cents) and translated to USD:
 * P&L movements at the monthly average rate, balances at the closing rate, so the roll-forward shows
 * the FX translation difference explicitly.
 */
import { toCents, toUsd, type Cents } from "./money";
import { addMonths, periodRange, type Period } from "./period";
import { Rng } from "./rng";
import {
  CAPITALIZABLE_FACTOR, ENTITIES, FIRST_ACTUAL, HARDWARE, IGCS_PIPELINE, IMPAIRMENTS, LAST_ACTUAL, PORTFOLIOS, costCenterCode,
  type Portfolio,
} from "./masterdata";
import type { AllocatedLine } from "./types";

/** Last month of the amortization and depreciation outlook (3 years past the last actual). */
export const OUTLOOK_END: Period = "2029-12";

export type Fx = (currency: string, period: Period) => number;

export interface Asset {
  assetId: string;
  assetType: "IGCS" | "Hardware";
  entity: string;
  currency: string;
  portfolioId: string;
  /** IGCS project (the portfolio, or a later phase such as CTB-CPR2); empty for hardware. */
  projectId: string;
  costCenter: string;
  devStart: Period | "";
  availableForUse: Period;
  usefulLifeMonths: number;
}

export interface RollforwardRow {
  assetId: string;
  period: Period;
  openingLc: Cents;
  additionsLc: Cents;
  amortizationLc: Cents;
  impairmentLc: Cents;
  closingLc: Cents;
  openingUsd: Cents;
  additionsUsd: Cents;
  amortizationUsd: Cents;
  impairmentUsd: Cents;
  fxDifferenceUsd: Cents;
  closingUsd: Cents;
  isActual: boolean;
}

export interface CapitalizationLine {
  entity: string;
  currency: string;
  portfolioId: string;
  assetId: string;
  account: string;
  costCenter: string;
  period: Period;
  costLc: Cents;
  devShare: number;
  capitalizedLc: Cents;
  capitalizedUsd: Cents;
}

export interface PlPosting {
  entity: string;
  currency: string;
  account: "6900" | "6810" | "6820";
  costCenter: string;
  portfolioId: string;
  period: Period;
  amountLc: Cents;
  amountUsd: Cents;
  isActual: boolean;
}

export interface TimeTracking {
  portfolioId: string;
  entity: string;
  period: Period;
  devShare: number;
}

// ---------------------------------------------------------------------------------------------
// Hardware register
// ---------------------------------------------------------------------------------------------

export interface HardwareVintage extends Asset {
  costLc: Cents;
}

/** Hardware refresh vintages from the first vintage year up to the last actual year. */
export function hardwareRegister(fxAverage: Fx, lastYear = Number(LAST_ACTUAL.slice(0, 4))): HardwareVintage[] {
  const out: HardwareVintage[] = [];
  for (let year = HARDWARE.firstVintage; year <= lastYear; year++) {
    for (const e of ENTITIES) {
      for (const [fn, split] of Object.entries(HARDWARE.functionSplit)) {
        const usd = HARDWARE.capexUsd2024 * (1 + HARDWARE.growth) ** (year - 2024) * e.employeeShare * split;
        const period = `${year}-01`;
        out.push({
          assetId: `HW-${e.id}-${fn}-${year}`, assetType: "Hardware", entity: e.id, currency: e.currency,
          portfolioId: "", projectId: "", costCenter: costCenterCode(e.id, fn), devStart: "", availableForUse: period,
          usefulLifeMonths: HARDWARE.lifeMonths, costLc: toCents(usd * fxAverage(e.currency, period)),
        });
      }
    }
  }
  return out;
}

/** Straight-line charge for month `p` of an asset with cost `cost`; the last month takes the rounding rest. */
export function straightLine(cost: Cents, start: Period, life: number, p: Period): Cents {
  const k = monthsBetween(start, p);
  if (k < 0 || k >= life) return 0;
  const monthly = Math.round(cost / life);
  return k === life - 1 ? cost - monthly * (life - 1) : monthly;
}

export const monthsBetween = (from: Period, to: Period) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

/** Hardware depreciation in local currency for one entity, cost center and month (feeds GL account 6800). */
export function hardwareDepreciationLc(register: readonly HardwareVintage[], entity: string, costCenter: string, p: Period): Cents {
  return register
    .filter((v) => v.entity === entity && v.costCenter === costCenter)
    .reduce((a, v) => a + straightLine(v.costLc, v.availableForUse, v.usefulLifeMonths, p), 0);
}

// ---------------------------------------------------------------------------------------------
// IGCS capitalization
// ---------------------------------------------------------------------------------------------

/** An IGCS project: a portfolio, or a later phase whose cost comes from `sourcePortfolioId`. */
export type IgcsPortfolio = Portfolio & Required<Pick<Portfolio, "devStart" | "availableForUse" | "usefulLifeMonths">> & { sourcePortfolioId?: string };

export const igcsPortfolios = (): IgcsPortfolio[] => PORTFOLIOS.filter((p): p is IgcsPortfolio =>
  p.igcs && !!p.devStart && !!p.availableForUse && !!p.usefulLifeMonths);

/** Pipeline phases approved by the close of `cutoff` (none for earlier versions). */
export function igcsPipeline(cutoff: Period): IgcsPortfolio[] {
  return IGCS_PIPELINE.filter((x) => x.approvedClose <= cutoff).map((x) => {
    const src = PORTFOLIOS.find((p) => p.id === x.sourcePortfolioId)!;
    return {
      ...src, id: x.id, name: x.name, sourcePortfolioId: x.sourcePortfolioId, devStart: x.devStart, availableForUse: x.availableForUse,
      usefulLifeMonths: x.usefulLifeMonths, devTimeShare: x.devTimeShare, openingCapitalizedUsd: undefined,
    };
  });
}

/** Every IGCS project a version with this cutoff knows: the portfolios, then the pipeline phases approved by then.
 *  Order matters: where two windows of one source portfolio overlap (a go-live moved later), the first listed wins. */
export const igcsProjects = (cutoff: Period): IgcsPortfolio[] => [...igcsPortfolios(), ...igcsPipeline(cutoff)];

/** The portfolio whose cost a project capitalizes. */
export const sourceOf = (pf: IgcsPortfolio) => pf.sourcePortfolioId ?? pf.id;

/** Monthly time-tracking share of development-phase hours, per IGCS portfolio and entity. */
export function timeTracking(seed = 38): TimeTracking[] {
  const rng = new Rng(seed);
  const out: TimeTracking[] = [];
  for (const pf of igcsPortfolios()) {
    for (const e of ENTITIES) {
      for (const p of periodRange(FIRST_ACTUAL, LAST_ACTUAL)) {
        if (p < pf.devStart || p >= pf.availableForUse) continue;
        const share = Math.min(0.95, Math.max(0.4, (pf.devTimeShare ?? 0.7) + rng.normal(0, 0.04)));
        out.push({ portfolioId: pf.id, entity: e.id, period: p, devShare: Math.round(share * 1000) / 1000 });
      }
    }
  }
  return out;
}

const igcsAssetId = (portfolioId: string, entity: string) => `${portfolioId}-${entity}`;

export interface AssetResult {
  assets: Asset[];
  capitalization: CapitalizationLine[];
  rollforward: RollforwardRow[];
  plPostings: PlPosting[];
  impairments: { assetId: string; period: Period; impairmentLc: Cents; reason: string }[];
}

export function runAssets(
  allocated: readonly AllocatedLine[],
  hardware: readonly HardwareVintage[],
  tracking: readonly TimeTracking[],
  fxAverage: Fx,
  fxClosing: Fx,
  impairmentList: typeof IMPAIRMENTS = IMPAIRMENTS,
  /** IGCS projects with their dates; a scenario can pass moved go-live dates. */
  igcs: readonly IgcsPortfolio[] = igcsPortfolios(),
): AssetResult {
  const share = new Map(tracking.map((t) => [`${t.portfolioId}|${t.entity}|${t.period}`, t.devShare]));
  const capitalization: CapitalizationLine[] = [];
  const plPostings: PlPosting[] = [];
  const assets: Asset[] = [...hardware];

  // 1. Capitalize development-phase cost from the reconciled actuals.
  // A portfolio can carry several projects (phases) with separate development windows.
  const bySource = new Map<string, IgcsPortfolio[]>();
  for (const p of igcs) bySource.set(sourceOf(p), [...(bySource.get(sourceOf(p)) ?? []), p]);
  for (const l of allocated) {
    const factor = CAPITALIZABLE_FACTOR[l.account];
    if (factor === undefined || l.finalLc <= 0) continue;
    // Research phase or in use: expensed.
    const pf = bySource.get(l.portfolioId)?.find((p) => l.period >= p.devStart && l.period < p.availableForUse);
    if (!pf) continue;
    const devShare = share.get(`${pf.id}|${l.entity}|${l.period}`) ?? 0;
    const capitalizedLc = Math.round(l.finalLc * devShare * factor);
    if (capitalizedLc === 0) continue;
    const capitalizedUsd = toUsd(capitalizedLc, fxAverage(l.currency, l.period));
    const assetId = igcsAssetId(pf.id, l.entity);
    capitalization.push({
      entity: l.entity, currency: l.currency, portfolioId: l.portfolioId, assetId, account: l.account,
      costCenter: l.costCenter, period: l.period, costLc: l.finalLc, devShare: devShare * factor, capitalizedLc, capitalizedUsd,
    });
    plPostings.push({
      entity: l.entity, currency: l.currency, account: "6900", costCenter: l.costCenter, portfolioId: l.portfolioId,
      period: l.period, amountLc: -capitalizedLc, amountUsd: -capitalizedUsd, isActual: l.period <= LAST_ACTUAL,
    });
  }

  // 2. Opening balances for software capitalized before the data starts, split by each entity's
  //    share of the portfolio's capitalizable cost in the first month.
  const opening = new Map<string, Cents>();
  for (const pf of igcs) {
    if (!pf.openingCapitalizedUsd) continue;
    const first = allocated.filter((l) => l.portfolioId === pf.id && l.period === FIRST_ACTUAL && CAPITALIZABLE_FACTOR[l.account] !== undefined);
    const total = first.reduce((a, l) => a + l.finalUsd, 0);
    for (const e of ENTITIES) {
      const eShare = first.filter((l) => l.entity === e.id).reduce((a, l) => a + l.finalUsd, 0) / total;
      if (eShare > 0) {
        opening.set(igcsAssetId(pf.id, e.id), toCents(pf.openingCapitalizedUsd * eShare * fxClosing(e.currency, addMonths(FIRST_ACTUAL, -1))));
      }
    }
  }

  // 3. One IGCS asset per portfolio and entity that has any capitalized cost.
  const additions = new Map<string, Map<Period, Cents>>();
  for (const c of capitalization) {
    const m = additions.get(c.assetId) ?? new Map<Period, Cents>();
    m.set(c.period, (m.get(c.period) ?? 0) + c.capitalizedLc);
    additions.set(c.assetId, m);
  }
  for (const pf of igcs) {
    for (const e of ENTITIES) {
      const id = igcsAssetId(pf.id, e.id);
      if (!additions.has(id) && !opening.has(id)) continue;
      assets.push({
        assetId: id, assetType: "IGCS", entity: e.id, currency: e.currency, portfolioId: sourceOf(pf), projectId: pf.id,
        costCenter: costCenterCode(e.id, "APP"), devStart: pf.devStart, availableForUse: pf.availableForUse,
        usefulLifeMonths: pf.usefulLifeMonths,
      });
    }
  }

  // 4. Monthly roll-forward from the first actual month to the end of the outlook.
  const rollforward: RollforwardRow[] = [];
  const impairments: AssetResult["impairments"] = [];
  const months = periodRange(FIRST_ACTUAL, OUTLOOK_END);
  for (const a of assets) {
    const hw = a.assetType === "Hardware" ? (a as HardwareVintage) : undefined;
    let openLc: Cents;
    if (hw) {
      // Hardware bought before the data starts: cost less depreciation charged before Dec 2023.
      openLc = hw.availableForUse < FIRST_ACTUAL
        ? hw.costLc - periodRange(hw.availableForUse, addMonths(FIRST_ACTUAL, -1)).reduce((s, p) => s + straightLine(hw.costLc, hw.availableForUse, hw.usefulLifeMonths, p), 0)
        : 0;
    } else {
      openLc = opening.get(a.assetId) ?? 0;
    }
    let openUsd = toUsd(openLc, fxClosing(a.currency, addMonths(FIRST_ACTUAL, -1)));

    for (const p of months) {
      const avg = fxAverage(a.currency, p);
      let addLc = 0;
      let amortLc = 0;
      if (hw) {
        addLc = p === hw.availableForUse && p >= FIRST_ACTUAL ? hw.costLc : 0;
        amortLc = straightLine(hw.costLc, hw.availableForUse, hw.usefulLifeMonths, p);
      } else {
        addLc = additions.get(a.assetId)?.get(p) ?? 0;
        const k = monthsBetween(a.availableForUse, p);
        if (k >= 0 && k < a.usefulLifeMonths && openLc > 0) {
          // Straight line over the remaining life; this also re-spreads the charge after an impairment.
          const remaining = a.usefulLifeMonths - k;
          amortLc = remaining === 1 ? openLc : Math.round(openLc / remaining);
        }
      }
      let impLc = 0;
      const imp = impairmentList.find((i) => i.portfolioId === a.projectId && i.period === p);
      if (imp && !hw) {
        impLc = Math.round((openLc + addLc - amortLc) * imp.share);
        impairments.push({ assetId: a.assetId, period: p, impairmentLc: impLc, reason: imp.reason });
      }
      const closeLc = openLc + addLc - amortLc - impLc;
      const addUsd = toUsd(addLc, avg);
      const amortUsd = toUsd(amortLc, avg);
      const impUsd = toUsd(impLc, avg);
      const closeUsd = toUsd(closeLc, fxClosing(a.currency, p));
      const isActual = p <= LAST_ACTUAL;
      if (openLc !== 0 || addLc !== 0 || closeLc !== 0) {
        rollforward.push({
          assetId: a.assetId, period: p, openingLc: openLc, additionsLc: addLc, amortizationLc: amortLc, impairmentLc: impLc,
          closingLc: closeLc, openingUsd: openUsd, additionsUsd: addUsd, amortizationUsd: amortUsd, impairmentUsd: impUsd,
          fxDifferenceUsd: closeUsd - (openUsd + addUsd - amortUsd - impUsd), closingUsd: closeUsd, isActual,
        });
      }
      if (!hw && amortLc !== 0) {
        plPostings.push({ entity: a.entity, currency: a.currency, account: "6810", costCenter: a.costCenter, portfolioId: a.portfolioId, period: p, amountLc: amortLc, amountUsd: amortUsd, isActual });
      }
      if (impLc !== 0) {
        plPostings.push({ entity: a.entity, currency: a.currency, account: "6820", costCenter: a.costCenter, portfolioId: a.portfolioId, period: p, amountLc: impLc, amountUsd: impUsd, isActual });
      }
      openLc = closeLc;
      openUsd = closeUsd;
    }
  }

  return { assets, capitalization, rollforward, plPostings, impairments };
}

/** Status of an asset at the last actual month, for the asset dimension. */
export function assetStatus(a: Asset, rollforward: readonly RollforwardRow[]): string {
  const last = rollforward.filter((r) => r.assetId === a.assetId && r.period <= LAST_ACTUAL).at(-1);
  if (a.assetType === "IGCS" && IMPAIRMENTS.some((i) => i.portfolioId === a.projectId && i.period <= LAST_ACTUAL)) return "In use, impaired";
  if (LAST_ACTUAL < a.availableForUse) return a.assetType === "Hardware" || (a.devStart && LAST_ACTUAL < a.devStart) ? "Planned" : "Under construction";
  if (!last || last.closingLc === 0) return "Fully depreciated";
  return "In use";
}
