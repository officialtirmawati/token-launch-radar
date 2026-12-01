// Launch Radar's model (radar-2): one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol that records no token and is not a wrapped, staked or bridged
// product of one that trades — the watchlist's rule, without its $50M floor. This snapshot that is
// 198 protocols: the 40 on the watchlist plus 158 more below it. Live-token protocols are kept apart
// in the Live view at the market's own values, never mixed into the ranked board.
//
// The implied value is fitted from the snapshot's own figures, never from a list of names:
//
//   fit      log(mcap) = a + b * log(TVL), least squares over the snapshot's live-token
//            protocols (a market multiple that falls as a protocol gets bigger, as the
//            market itself does). The dashboard prints a, b, R-squared and n.
//   odds     the cohort launch rate: the share of protocols like this one that already
//            have a token — 0.7 * its age bucket's rate + 0.3 * its category's rate
//            (categories with fewer than 20 protocols in the cohort use the bucket alone).
//   growth   1 + clamp(change_7d, -60, 120) / 100 * 0.5
//   maturity 0.6 + min(age_days, 1095) / 1095 * 0.4 (age unknown: 365 days)
//   breadth  1 + 0.02 * min(chains - 1, 5)
//   implied  max(1, round(exp(a + b * ln(TVL)) * odds * growth * maturity * breadth))
//
// An implied value is this entry's own estimate, never make.fun's, and never a prediction that a
// token will be issued or when. A protocol the snapshot records as having no token may still have
// one its DefiLlama record does not carry.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The fitted comps curve, with its own validation. */
export interface Fit {
  intercept: number;
  slope: number;
  r2: number;
  n: number;
  fallback: boolean;
  fallback_multiple: number;
}

/** One cohort rate: how many protocols, how many already have a token. */
export interface CohortCell {
  n: number;
  token: number;
  rate: number;
}

/** The launch-odds tables the model reads at run time. */
export interface OddsTable {
  buckets: CohortCell[];
  unknown: CohortCell;
  categories: Record<string, CohortCell>;
}

/** The model's constants. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_max_chains: number;
  odds_bucket_weight: number;
  odds_min_category_n: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_step: 0.02,
  breadth_max_chains: 5,
  odds_bucket_weight: 0.7,
  odds_min_category_n: 20,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    fitted_value_usd: number;
    launch_odds: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  verdict: 'FARM' | 'THIN' | 'SKIP';
  gas_usd: number;
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  fitted_value_usd: number;
  launch_odds: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  gas_usd: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  fit: Fit;
  odds: OddsTable;
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** Whole words in a name that mark a wrapped or staked product. */
const WRAPPED_WORDS = /\b(wrapped|staked|staking)\b/i;
/** An exchange's name at the start of a protocol name. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol is a launch candidate: pre-token and not a wrapped, staked or bridged product. */
export function isCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORDS.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The age buckets the cohort odds are read from: [from, to) in days. */
export const AGE_BUCKETS: Array<[number, number]> = [
  [0, 180],
  [180, 365],
  [365, 730],
  [730, 1100],
  [1100, Infinity],
];

/** Which bucket an age falls in, or -1 when the age is unknown. */
function bucketOf(age: number | null): number {
  if (age === null) return -1;
  for (let i = 0; i < AGE_BUCKETS.length; i++) {
    const [lo, hi] = AGE_BUCKETS[i]!;
    if (age >= lo && age < hi) return i;
  }
  return AGE_BUCKETS.length - 1;
}

/**
 * The cohort odds, read from the snapshot at run time: among the protocols that are neither an
 * exchange nor a versioned pool, the share that already has a token, by age bucket and by category.
 */
export function cohortOdds(snapshot: Snapshot): OddsTable {
  const cohort = snapshot.protocols.filter((p) => p.category !== 'CEX' && !VERSIONED.test(p.name));
  const cell = (list: SnapshotProtocol[]): CohortCell => {
    const token = list.filter((p) => !isPreToken(p)).length;
    return { n: list.length, token, rate: list.length > 0 ? token / list.length : 0 };
  };
  const buckets = AGE_BUCKETS.map(([lo, hi]) =>
    cell(cohort.filter((p) => {
      const a = ageDays(snapshot.as_of, p.listed_at);
      return a !== null && a >= lo && a < hi;
    })),
  );
  const unknown = cell(cohort.filter((p) => ageDays(snapshot.as_of, p.listed_at) === null));
  const categories: Record<string, CohortCell> = {};
  for (const p of cohort) {
    const c = p.category ?? 'Uncategorized';
    (categories[c] ??= { n: 0, token: 0, rate: 0 }).n++;
    if (!isPreToken(p)) categories[c]!.token++;
  }
  for (const c of Object.values(categories)) c.rate = c.n > 0 ? c.token / c.n : 0;
  return { buckets, unknown, categories };
}

/** One protocol's launch odds from the cohort tables. */
export function launchOdds(p: SnapshotProtocol, snapshot: Snapshot, odds: OddsTable, model: ModelConstants): number {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const bucket = bucketOf(age) >= 0 ? odds.buckets[bucketOf(age)]! : odds.unknown;
  let rate = bucket.rate;
  const cat = odds.categories[p.category ?? 'Uncategorized'];
  if (cat !== undefined && cat.n >= model.odds_min_category_n) {
    rate = model.odds_bucket_weight * bucket.rate + (1 - model.odds_bucket_weight) * cat.rate;
  }
  return Math.min(0.95, Math.max(0.05, rate));
}

/**
 * The comps curve, fitted on the snapshot's live-token protocols: least squares of log(mcap) on
 * log(TVL). Falls back to the median market-cap-per-TVL when the fit has too little to stand on.
 */
export function fitCurve(snapshot: Snapshot): Fit {
  const pts = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name) && p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0)
    .map((p) => [Math.log(p.tvl_usd), Math.log(p.mcap_usd!)] as [number, number]);
  const multiples = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0)
    .map((p) => p.mcap_usd! / p.tvl_usd)
    .sort((a, b) => a - b);
  const fallbackMultiple = multiples.length > 0 ? multiples[Math.floor(multiples.length / 2)]! : 0.2;
  const n = pts.length;
  if (n < 10) return { intercept: 0, slope: 0, r2: 0, n, fallback: true, fallback_multiple: fallbackMultiple };
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const intercept = (sy - slope * sx) / n;
  if (!Number.isFinite(slope) || !Number.isFinite(intercept) || slope <= 0) {
    return { intercept: 0, slope: 0, r2: 0, n, fallback: true, fallback_multiple: fallbackMultiple };
  }
  const meanY = sy / n;
  let ssTot = 0;
  let ssRes = 0;
  for (const [x, y] of pts) {
    ssTot += (y - meanY) * (y - meanY);
    const r = y - (intercept + slope * x);
    ssRes += r * r;
  }
  const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  return { intercept, slope, r2, n, fallback: false, fallback_multiple: fallbackMultiple };
}

/** The fitted value of one TVL under the curve, or the fallback multiple. */
export function fittedValue(tvlUsd: number, fit: Fit): number {
  if (fit.fallback) return Math.max(1, Math.round(tvlUsd * fit.fallback_multiple));
  return Math.max(1, Math.round(Math.exp(fit.intercept + fit.slope * Math.log(tvlUsd))));
}

/** The multipliers and the implied value one protocol gets. */
export function impliedValue(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fit: Fit,
  odds: OddsTable,
  model: ModelConstants,
): { fitted: number; odds: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; implied: number; age: number | null } {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const fitted = fittedValue(p.tvl_usd, fit);
  const launch = launchOdds(p, snapshot, odds, model);
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + model.breadth_step * Math.min(Math.max(p.chains.length - 1, 0), model.breadth_max_chains);
  const implied = Math.max(1, Math.round(fitted * launch * growthMult * maturityMult * breadthMult));
  return { fitted, odds: launch, growthPct, growthMult, maturityMult, breadthMult, implied, age };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** One transaction's gas on a chain, in whole US dollars. */
export function gasForChain(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Solana') return 0.05;
  if (chain === 'Tron' || chain === 'Base' || chain === 'Arbitrum' || chain === 'Optimism' || chain === 'Polygon') return 1;
  return 0.5;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa') || c.includes('anchor btc') || c.includes('decentralized btc')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('chain')) return `Move $${capital} onto ${chain} and use ${name}'s flagship app with the funds.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's second, different qualifying action. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow a small amount against the supply on ${name}, then repay it the same week.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Swap a small amount inside ${name}'s pool on ${chain} so the wallet shows trading activity too.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge a second, smaller amount back through ${name} and keep the receipt.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim any staking rewards from ${name} and restake them instead of selling.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and open a fresh one, so the account shows two separate trades.`;
  if (c.includes('prediction')) return `Place a second position on a different market on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit into a second ${name} vault on ${chain} so the wallet holds two vault positions.`;
  if (c.includes('stable')) return `Provide the stable asset as liquidity in a pool on ${chain} for one week.`;
  if (c.includes('rwa') || c.includes('anchor btc') || c.includes('decentralized btc')) return `Stake the receipt token from ${name} where its app offers staking.`;
  if (c.includes('insurance')) return `Top up the cover on ${name} once, so the policy shows continued activity.`;
  if (c.includes('chain')) return `Vote once in ${name}'s governance with the funds on ${chain}.`;
  return `Make a second, different deposit into ${name} on ${chain} from the same wallet.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. Every step is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasForChain(chain);
  const gasText = gas >= 1 ? `$${gas}` : `$${gas.toFixed(2)}`;
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about ${gasText} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, capital, chain),
      cost: `about ${gasText} of gas`,
      time: '10 minutes',
    },
    {
      text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      cost: `about ${gasText} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The gas a whole plan costs: the setup, the second action and one transaction a week of the hold. */
export function planGasUsd(p: SnapshotProtocol, age: number | null): number {
  const gas = gasForChain(chainOf(p));
  const weeks = Math.ceil(holdDaysFor(age) / 7);
  return Math.round((gas * (2 + weeks) + 3) * 100) / 100;
}

/** Whether the plan is worth its gas at this size: FARM under 5% of the capital, THIN under 15%. */
export function verdictFor(capital: number, gasUsd: number): 'FARM' | 'THIN' | 'SKIP' {
  const share = gasUsd / capital;
  if (share < 0.05) return 'FARM';
  if (share < 0.15) return 'THIN';
  return 'SKIP';
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const fit = fitCurve(snapshot);
  const odds = cohortOdds(snapshot);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find((q) => q.slug === slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isCandidate(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot, fit, odds, model);
    const capital = capitalFor(p);
    const gas = planGasUsd(p, v.age);
    return { p, v, capital, gas };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    model: {
      fitted_value_usd: s.v.fitted,
      // Full precision, not rounded: the dashboard recomputes the implied value from this row's
      // own figures, and the recomputation must land on the board's number to the dollar.
      launch_odds: s.v.odds,
      growth_pct: round4(s.v.growthPct),
      growth_multiplier: round4(s.v.growthMult),
      maturity_multiplier: round4(s.v.maturityMult),
      breadth_multiplier: round4(s.v.breadthMult),
      age_days: s.v.age,
    },
    verdict: verdictFor(s.capital, s.gas),
    gas_usd: s.gas,
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const fit = fitCurve(snapshot);
  const odds = cohortOdds(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    fit,
    odds,
    watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_implied_usd: board.reduce((n, r) => n + r.implied_value_usd, 0),
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      mcap_usd: r.mcap_usd,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      fitted_value_usd: r.model.fitted_value_usd,
      launch_odds: r.model.launch_odds,
      growth_multiplier: r.model.growth_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      breadth_multiplier: r.model.breadth_multiplier,
      verdict: r.verdict,
      gas_usd: r.gas_usd,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
