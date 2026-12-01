// Token Launch Radar — the "radar-2" model.
//
// A pre-token protocol is valued the way a private company is valued: take the
// market-cap / TVL multiples of live-token protocols in the same category,
// shrink them toward the overall multiple, and apply the result to the
// protocol's own TVL, adjusted for how fast its TVL is moving, how long it
// has run with no token on record, and how many chains it runs on.
//
// Everything here is derived from the snapshot at run time. No protocol name
// is ever written into the model: the board is whatever the snapshot's
// figures produce.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelBreakdown {
  comp_ratio: number;
  comp_n: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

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
  confidence: number;
  confidence_band: 'High' | 'Medium' | 'Low';
  comp_ratio: number;
  comp_n: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  comp_ratio: number | null;
}

export interface CategoryComp {
  category: string;
  comp_n: number;
  median_ratio: number;
  comp_ratio: number;
}

export interface RadarBuild {
  board: BoardRow[];
  live: LiveRow[];
  comps: CategoryComp[];
  overall_median_ratio: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  protocol_count: number;
}

/** The model's constants, written out so the dashboard can show them. */
export const MODEL_CONSTANTS = {
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.75,
  maturity_range: 0.25,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_prior: 6,
  ratio_floor: 0.03,
  ratio_cap: 0.9,
  breadth_per_chain: 0.02,
  breadth_max_extra: 4,
} as const;

export const MODEL_VERSION = 'radar-2';

/** Categories the radar never ranks: bridges, staking wrappers and exchanges. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** How many early (below-the-floor) rows the board may carry at most. */
const EARLY_LIMIT = 210;

// ------------------------------------------------------------------ helpers

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

function median(values: number[]): number {
  if (values.length === 0) return 0.2;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Parse a YYYY-MM-DD day as a UTC midnight timestamp, or null when it is not one. */
function dayMs(text: string | null): number | null {
  if (typeof text !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (m === null) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(ms);
  if (back.getUTCFullYear() !== Number(m[1]) || back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) return null;
  return ms;
}

/** Whole days from listed_at to as_of: 0 when the listing is after as_of, null when unknown. */
export function ageDays(protocol: SnapshotProtocol, asOfMs: number): number | null {
  const listed = dayMs(protocol.listed_at);
  if (listed === null) return null;
  return Math.max(0, Math.floor((asOfMs - listed) / 86400000));
}

/** True when the record shows a token (a market cap, a Gecko id or a symbol). */
export function hasToken(protocol: SnapshotProtocol): boolean {
  return protocol.mcap_usd !== null || protocol.gecko_id !== null || protocol.symbol !== null;
}

const VERSION_SUFFIX = / (?:[Vv]\d+(?:\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(?:wrapped|staked|staking)\b/i;

/** True when the protocol may be ranked: no token on record and not a wrapped, staked, bridged or exchange product. */
export function isRankable(protocol: SnapshotProtocol): boolean {
  if (hasToken(protocol)) return false;
  if (protocol.category !== null && EXCLUDED_CATEGORIES.has(protocol.category)) return false;
  if (VERSION_SUFFIX.test(protocol.name)) return false;
  if (WRAPPED_WORD.test(protocol.name)) return false;
  for (const prefix of EXCHANGE_PREFIXES) {
    if (protocol.name === prefix || protocol.name.startsWith(`${prefix} `)) return false;
  }
  return true;
}

// ------------------------------------------------------------------ comps

interface CompStats {
  overall: number;
  byCategory: Map<string, { n: number; median: number; ratio: number }>;
}

function compStats(protocols: SnapshotProtocol[]): CompStats {
  const all: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of protocols) {
    if (!hasToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = Math.min(p.mcap_usd / p.tvl_usd, 1.0);
    all.push(ratio);
    if (p.category !== null) {
      const list = perCategory.get(p.category) ?? [];
      list.push(ratio);
      perCategory.set(p.category, list);
    }
  }
  const overall = median(all);
  const byCategory = new Map<string, { n: number; median: number; ratio: number }>();
  for (const [category, ratios] of perCategory) {
    const med = median(ratios);
    let ratio: number;
    if (ratios.length < 3) {
      ratio = overall;
    } else {
      ratio = (ratios.length * med + MODEL_CONSTANTS.shrink_prior * overall) / (ratios.length + MODEL_CONSTANTS.shrink_prior);
    }
    ratio = clamp(ratio, MODEL_CONSTANTS.ratio_floor, MODEL_CONSTANTS.ratio_cap);
    byCategory.set(category, { n: ratios.length, median: med, ratio });
  }
  return { overall, byCategory };
}

/** The multiple a category is valued at, and how many comps back it. */
function categoryRatio(stats: CompStats, category: string | null): { ratio: number; n: number } {
  if (category === null) {
    return { ratio: clamp(stats.overall, MODEL_CONSTANTS.ratio_floor, MODEL_CONSTANTS.ratio_cap), n: 0 };
  }
  const entry = stats.byCategory.get(category);
  if (entry === undefined) {
    return { ratio: clamp(stats.overall, MODEL_CONSTANTS.ratio_floor, MODEL_CONSTANTS.ratio_cap), n: 0 };
  }
  return { ratio: entry.ratio, n: entry.n };
}

// ------------------------------------------------------------------ scoring

interface Score {
  implied: number;
  ratio: number;
  compN: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
  confidence: number;
  band: 'High' | 'Medium' | 'Low';
}

function scoreProtocol(protocol: SnapshotProtocol, stats: CompStats, asOfMs: number): Score {
  const { ratio, n } = categoryRatio(stats, protocol.category);
  const growthPct = protocol.change_7d === null ? 0 : clamp(protocol.change_7d, MODEL_CONSTANTS.growth_floor, MODEL_CONSTANTS.growth_cap);
  const growthMult = 1 + (growthPct / 100) * MODEL_CONSTANTS.growth_weight;
  const age = ageDays(protocol, asOfMs);
  const effectiveAge = age === null ? MODEL_CONSTANTS.unknown_age_days : Math.max(age, 0);
  const maturityMult =
    MODEL_CONSTANTS.maturity_floor + (Math.min(effectiveAge, MODEL_CONSTANTS.maturity_days) / MODEL_CONSTANTS.maturity_days) * MODEL_CONSTANTS.maturity_range;
  const breadthMult =
    1 + MODEL_CONSTANTS.breadth_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), MODEL_CONSTANTS.breadth_max_extra);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * ratio * growthMult * maturityMult * breadthMult));

  let confidence = 55;
  if (n >= 8) confidence += 15;
  else if (n >= 4) confidence += 10;
  else if (n >= 2) confidence += 5;
  if (age !== null) confidence += 5;
  if (protocol.change_7d !== null) confidence += 5;
  if (protocol.tvl_usd >= 500_000_000) confidence += 5;
  else if (protocol.tvl_usd >= 100_000_000) confidence += 3;
  if (protocol.change_7d !== null && Math.abs(protocol.change_7d) > 50) confidence -= 5;
  if (age !== null && age < 90) confidence -= 5;
  confidence = clamp(confidence, 35, 95);
  const band: Score['band'] = confidence >= 75 ? 'High' : confidence >= 60 ? 'Medium' : 'Low';

  return { implied, ratio, compN: n, growthPct, growthMult, maturityMult, breadthMult, age, confidence, band };
}

// ------------------------------------------------------------------ farm plans

type FarmKind = 'lend' | 'pool' | 'bridge' | 'stake' | 'perp' | 'predict' | 'vault' | 'stable' | 'rwa' | 'cover' | 'pay' | 'other';

/** The kind of work a protocol asks of a farmer, read from its category alone. */
function farmKind(category: string | null): FarmKind {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lending') || c.includes('cdp') || c.includes('collateral')) return 'lend';
  if (c.includes('dex') || c.includes('yield') || c.includes('leverag') || c.includes('farm') || c.includes('liquidity manager')) return 'pool';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('stak')) return 'stake';
  if (c.includes('perpetual') || c.includes('deriv') || c.includes('basis') || c.includes('options') || c.includes('synthetics')) return 'perp';
  if (c.includes('prediction')) return 'predict';
  if (c.includes('curator') || c.includes('allocator')) return 'vault';
  if (c.includes('stable')) return 'stable';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('insurance')) return 'cover';
  if (c.includes('payment')) return 'pay';
  return 'other';
}

const MAIN_ACTION: Record<FarmKind, (name: string, chain: string, capital: number) => string> = {
  lend: (name, chain, capital) => `Supply $${capital} of USDC to ${name} on ${chain} and leave the position open.`,
  pool: (name, chain, capital) => `Add $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position in range.`,
  bridge: (name, chain, capital) => `Bridge $${capital} of USDC to ${chain} through ${name} and hold the received funds there.`,
  stake: (name, chain, capital) => `Stake $${capital} of ${chain}'s staking asset through ${name} and keep it staked.`,
  perp: (name, chain, capital) => `Deposit $${capital} of USDC as margin on ${name} (${chain}) and open one small hedged position.`,
  predict: (name, chain, capital) => `Fund ${name} on ${chain} with $${capital} and place one market position.`,
  vault: (name, chain, capital) => `Put $${capital} into a ${name} vault on ${chain} and hold the shares.`,
  stable: (name, chain, capital) => `Mint or deposit $${capital} of ${name}'s stable asset on ${chain} and hold it.`,
  rwa: (name, chain, capital) => `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it.`,
  cover: (name, chain, capital) => `Buy $${capital} of cover from ${name} on ${chain} for a position you already hold.`,
  pay: (name, chain, capital) => `Route $${capital} of payments through ${name} on ${chain} and keep the receipts.`,
  other: (name, chain, capital) => `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`,
};

const MAIN_RISK: Record<FarmKind, string> = {
  lend: 'A sharp price fall can liquidate a borrowed position, so keep any loan well below its limit before adding more.',
  pool: 'Impermanent loss can eat pool fees, so check the pool price range every week before adding more.',
  bridge: 'A bridge can pause withdrawals, so never bridge more than you can leave parked for a week.',
  stake: 'Slashing or an unbonding delay can lock funds, so read the unbonding time before adding more.',
  perp: 'Leverage can wipe margin fast, so keep the position small and set a stop before adding more.',
  predict: 'A market can resolve against you, so treat the stake as money you can afford to lose.',
  vault: 'Smart-contract risk is real on every protocol, so never deposit more than you can afford to lose.',
  stable: 'A stable asset can depeg, so watch its peg and spread before adding more.',
  rwa: 'The underlying asset can be illiquid, so check the redemption terms before adding more.',
  cover: 'Smart-contract risk is real on every protocol, so never deposit more than you can afford to lose.',
  pay: 'Smart-contract risk is real on every protocol, so never deposit more than you can afford to lose.',
  other: 'Smart-contract risk is real on every protocol, so never deposit more than you can afford to lose.',
};

function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Seven concrete steps for one protocol, each with its cost and time. */
export function farmPlan(protocol: SnapshotProtocol, age: number | null): string[] {
  const kind = farmKind(protocol.category);
  const capital = capitalFor(protocol.tvl_usd);
  const hold = holdDaysFor(age);
  const chain = protocol.chains[0] ?? 'its main chain';
  const gas = capital >= 150 ? 'about $8 of gas' : 'about $4 of gas';
  const raw: Array<[string, string, string]> = [
    [
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      'under $3 of gas for the first transaction',
      '5 minutes',
    ],
    [MAIN_ACTION[kind](protocol.name, chain, capital), `$${capital} of capital and ${gas}`, '15 minutes to set up'],
    [
      'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep a receipt for each one.',
      'about $2 of gas a week',
      '10 minutes a week',
    ],
    [
      `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      `the $${capital} stays in the position`,
      `${hold} days`,
    ],
    [`Before adding more, check the main risk: ${MAIN_RISK[kind]}`, 'no fee to check', '10 minutes'],
    [
      `Before withdrawing, open ${protocol.name}'s own points or rewards page and claim only from the link it publishes, and never pay to claim.`,
      'no fee to check',
      '10 minutes',
    ],
    [
      'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      'nothing but the log',
      '5 minutes',
    ],
  ];
  return raw.map(([action, cost, time]) => {
    let step = `${action} Cost: ${cost}. Time: ${time}.`;
    if (step.length > 600) step = `${step.slice(0, 597)}...`;
    if (step.length < 20) step = step.padEnd(20, ' ');
    return step;
  });
}

// ------------------------------------------------------------------ snapshot

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fail(msg: string): never {
  throw new Error(`token radar: bad snapshot: ${msg}`);
}

/** Parse and validate snapshot JSON; throws a plain Error on anything malformed. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('not valid JSON');
  }
  if (!isRecord(raw)) fail('the top level must be an object');
  if (typeof raw.as_of !== 'string' || dayMs(raw.as_of) === null) fail('as_of must be a YYYY-MM-DD date');
  if (typeof raw.source !== 'string' || raw.source.length === 0) fail('source must be a non-empty string');
  if (typeof raw.floor_usd !== 'number' || !Number.isSafeInteger(raw.floor_usd) || raw.floor_usd <= 0) {
    fail('floor_usd must be a positive whole number');
  }
  if (!Array.isArray(raw.protocols)) fail('protocols must be an array');
  if (!Array.isArray(raw.watchlist) || raw.watchlist.some((s) => typeof s !== 'string')) {
    fail('watchlist must be an array of slugs');
  }
  const protocols: SnapshotProtocol[] = raw.protocols.map((p, i) => {
    if (!isRecord(p)) fail(`protocols[${i}] must be an object`);
    const bad = (field: string): never => fail(`protocols[${i}].${field} is missing or the wrong type`);
    if (typeof p.slug !== 'string' || p.slug.length === 0 || /\s/.test(p.slug)) bad('slug');
    if (typeof p.name !== 'string' || p.name.length === 0) bad('name');
    if (!(p.category === null || typeof p.category === 'string')) bad('category');
    if (!Array.isArray(p.chains) || p.chains.some((c) => typeof c !== 'string')) bad('chains');
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd) || p.tvl_usd < 0) bad('tvl_usd');
    if (!(p.change_7d === null || typeof p.change_7d === 'number')) bad('change_7d');
    if (!(p.mcap_usd === null || typeof p.mcap_usd === 'number')) bad('mcap_usd');
    if (!(p.listed_at === null || typeof p.listed_at === 'string')) bad('listed_at');
    if (!(p.gecko_id === null || typeof p.gecko_id === 'string')) bad('gecko_id');
    if (!(p.symbol === null || typeof p.symbol === 'string')) bad('symbol');
    return p as unknown as SnapshotProtocol;
  });
  return {
    as_of: raw.as_of as string,
    source: raw.source as string,
    floor_usd: raw.floor_usd as number,
    protocols,
    watchlist: raw.watchlist as string[],
  };
}

// ------------------------------------------------------------------ the board

function toRow(protocol: SnapshotProtocol, score: Score): BoardRow {
  return {
    rank: 0,
    slug: protocol.slug,
    name: protocol.name,
    category: protocol.category,
    chains: [...protocol.chains],
    tvl_usd: protocol.tvl_usd,
    change_7d: protocol.change_7d,
    mcap_usd: protocol.mcap_usd,
    listed_at: protocol.listed_at,
    gecko_id: protocol.gecko_id,
    symbol: protocol.symbol,
    token_status: 'pre-token',
    age_days: score.age,
    implied_value_usd: score.implied,
    confidence: score.confidence,
    confidence_band: score.band,
    comp_ratio: round4(score.ratio),
    comp_n: score.compN,
    model: {
      comp_ratio: round4(score.ratio),
      comp_n: score.compN,
      growth_pct: round4(score.growthPct),
      growth_multiplier: round4(score.growthMult),
      maturity_multiplier: round4(score.maturityMult),
      breadth_multiplier: round4(score.breadthMult),
      age_days: score.age,
    },
    farm_steps: farmPlan(protocol, score.age),
  };
}

/** Score the snapshot into the ranked board, the live-token list and the comps table. */
export function buildRadar(snapshot: Snapshot): RadarBuild {
  const asOfMs = dayMs(snapshot.as_of)!;
  const stats = compStats(snapshot.protocols);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);

  const watchRows: BoardRow[] = [];
  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol === undefined) continue;
    watchRows.push(toRow(protocol, scoreProtocol(protocol, stats, asOfMs)));
  }

  const early = snapshot.protocols
    .filter((p) => !watchlistSet.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ protocol: p, score: scoreProtocol(p, stats, asOfMs) }))
    .sort((a, b) => b.score.implied - a.score.implied || (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0))
    .slice(0, EARLY_LIMIT)
    .map(({ protocol, score }) => toRow(protocol, score));

  const board = [...watchRows, ...early].sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => hasToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      comp_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));

  const comps: CategoryComp[] = [...stats.byCategory.entries()]
    .map(([category, entry]) => ({ category, comp_n: entry.n, median_ratio: round4(entry.median), comp_ratio: round4(entry.ratio) }))
    .sort((a, b) => b.comp_n - a.comp_n || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));

  return {
    board,
    live,
    comps,
    overall_median_ratio: round4(stats.overall),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - watchRows.length,
    live_size: live.length,
    protocol_count: snapshot.protocols.length,
  };
}

// ------------------------------------------------------------------ validation

/** The first thing wrong with a board, or null when it is sound. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, fewer than the 100 a board needs`;
  const seen = new Set<string>();
  for (const row of board) {
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${row.slug} has rank ${row.rank}, expected ${i + 1}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${row.slug} has a non-positive implied value`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${row.slug} is out of implied-value order`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${Array.isArray(row.farm_steps) ? row.farm_steps.length : 0} farm steps, outside 3..12`;
    }
    for (const step of row.farm_steps) {
      if (typeof step !== 'string' || step.trim().length < 20 || step.trim().length > 600) {
        return `row ${row.slug} has a farm step outside 20..600 characters`;
      }
    }
  }
  if (board.length >= 2 && board.every((row) => row.implied_value_usd === board[0]!.implied_value_usd)) {
    return 'every row shares one implied value, so the board ranks nothing';
  }
  return null;
}

// ------------------------------------------------------------------ dashboard data

/** The dashboard's dataset, as one script assigning window.RADAR. */
export function dataScript(snapshot: Snapshot, build: RadarBuild): string {
  const dataset = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: { ...MODEL_CONSTANTS },
    model_version: MODEL_VERSION,
    watchlist_size: build.watchlist_size,
    board_size: build.board_size,
    early_size: build.early_size,
    live_size: build.live_size,
    overall_median_ratio: build.overall_median_ratio,
    comps: build.comps,
    rows: build.board.map((row) => ({
      rank: row.rank,
      slug: row.slug,
      name: row.name,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      mcap_usd: row.mcap_usd,
      listed_at: row.listed_at,
      age_days: row.age_days,
      implied_value_usd: row.implied_value_usd,
      confidence: row.confidence,
      confidence_band: row.confidence_band,
      comp_ratio: row.comp_ratio,
      comp_n: row.comp_n,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
      breadth_multiplier: row.model.breadth_multiplier,
      farm_steps: row.farm_steps,
    })),
    live: build.live,
  };
  return `window.RADAR=${JSON.stringify(dataset)};\n`;
}
