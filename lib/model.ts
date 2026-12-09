// Token Launch Radar: the valuation model.
//
// The board ranks protocols that record no token yet by what a launch
// would be worth if their record stayed as it is. Nothing here is a
// hardcoded list of names: every number is derived from the sealed
// snapshot's own figures, in three steps.
//
// 1. Peer multiples. Protocols whose token already trades tell us what
//    the market pays per dollar of TVL in their category: the median
//    market-cap/TVL ratio of the tokenised protocols in a category is
//    that category's multiple. A category with too few tokenised peers
//    falls back to the median of its category family, then to the
//    global median, so every pre-token protocol is priced against real
//    trades, never against a guess.
// 2. Growth. A protocol whose TVL grew over the last seven days is
//    worth more at launch than one that shrank: the multiple is scaled
//    by a bounded growth factor read from the snapshot's change_7d.
// 3. Maturity. A protocol that has run for years with no token has a
//    record a launch can be priced on; a three-week-old one does not.
//    The maturity factor rises with the days since DefiLlama first
//    tracked the protocol and levels off at two years.
//
// implied = TVL x category multiple x growth factor x maturity factor,
// rounded to whole dollars and capped so no single board row claims
// more than the largest token valuation the snapshot itself records
// times three. Farm plans are written per category from the protocol's
// own chains and TVL tier, with the cost and time of each step stated.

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

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  multiple: number;
  multiple_source: string;
  growth_factor: number;
  maturity_factor: number;
  implied_value_usd: number;
  farm_steps: string[];
  farm_cost_usd: number;
  farm_weeks: number;
  peers: { name: string; symbol: string | null; mcap_usd: number; tvl_usd: number; ratio: number }[];
}

export interface RadarData {
  as_of: string;
  generated_from: string;
  stats: {
    protocols: number;
    pre_token: number;
    watchlist: number;
    board_rows: number;
    global_multiple: number;
    categories: number;
  };
  model_notes: string[];
  rows: RadarRow[];
  live: { name: string; symbol: string | null; category: string | null; mcap_usd: number; tvl_usd: number; ratio: number }[];
}

export class SnapshotError extends Error {}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const snap = raw as Snapshot;
  if (!snap || !Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) {
    throw new SnapshotError('snapshot lacks protocols or watchlist');
  }
  return snap;
}

/** Whole days between the listing date and the snapshot date, or null. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
}

const DERIVATIVE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX',
]);
const DERIVATIVE_WORDS = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(v\d+|\d+\.\d+)$/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** The house's exclusion shape, applied to rows beyond the watchlist:
 * a pre-token protocol that is really a wrapped, staked or bridged
 * product of a token that already trades is not a launch candidate. */
export function isDerivative(p: SnapshotProtocol): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return true;
  if (DERIVATIVE_WORDS.test(p.name)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Category families: categories that price alike share a fallback. */
const FAMILY: Record<string, string> = {
  'Dexs': 'trading', 'Derivatives': 'trading', 'Perpetuals': 'trading',
  'Options': 'trading', 'Prediction Market': 'trading',
  'Lending': 'credit', 'CDP': 'credit', 'Credit': 'credit',
  'Yield': 'yield', 'Yield Aggregator': 'yield', 'Farming': 'yield',
  'Leveraged Farming': 'yield', 'Liquidity Manager': 'yield',
  'Chain': 'infrastructure', 'Bridge': 'infrastructure',
  'Canonical Bridge': 'infrastructure', 'Oracle': 'infrastructure',
  'Payments': 'infrastructure', 'RWA': 'infrastructure',
  'Launchpad': 'infrastructure', 'NFT Marketplace': 'consumer',
  'Gaming': 'consumer', 'Social': 'consumer', 'NFT Lending': 'consumer',
};

export interface Multiples {
  byCategory: Map<string, { multiple: number; peers: number }>;
  byFamily: Map<string, { multiple: number; peers: number }>;
  global: number;
  globalPeers: number;
}

/** Median market-cap/TVL of the tokenised protocols, by category. */
export function peerMultiples(protocols: SnapshotProtocol[]): Multiples {
  const cat = new Map<string, number[]>();
  const fam = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    if (p.category) {
      const list = cat.get(p.category) ?? [];
      list.push(ratio);
      cat.set(p.category, list);
      const family = FAMILY[p.category];
      if (family) {
        const fl = fam.get(family) ?? [];
        fl.push(ratio);
        fam.set(family, fl);
      }
    }
  }
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [name, ratios] of cat) {
    if (ratios.length >= 3) byCategory.set(name, { multiple: median(ratios), peers: ratios.length });
  }
  const byFamily = new Map<string, { multiple: number; peers: number }>();
  for (const [name, ratios] of fam) {
    if (ratios.length >= 3) byFamily.set(name, { multiple: median(ratios), peers: ratios.length });
  }
  return { byCategory, byFamily, global: median(all), globalPeers: all.length };
}

export function growthFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  const clamped = Math.max(-50, Math.min(100, change7d));
  return 1 + (clamped / 100) * 0.5;
}

export function maturityFactor(age: number | null): number {
  if (age === null) return 0.9;
  return 0.75 + 0.5 * Math.min(age / 720, 1);
}

export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  multiples: Multiples,
  cap: number,
): { implied: number; multiple: number; source: string; growth: number; maturity: number; age: number | null } {
  let multiple = multiples.global;
  let source = `global median of ${multiples.globalPeers} tokenised protocols`;
  if (p.category && multiples.byCategory.has(p.category)) {
    const hit = multiples.byCategory.get(p.category)!;
    multiple = hit.multiple;
    source = `${p.category} median of ${hit.peers} tokenised peers`;
  } else if (p.category && FAMILY[p.category] && multiples.byFamily.has(FAMILY[p.category]!)) {
    const hit = multiples.byFamily.get(FAMILY[p.category]!)!;
    multiple = hit.multiple;
    source = `${FAMILY[p.category]} family median of ${hit.peers} tokenised peers`;
  }
  const growth = growthFactor(p.change_7d);
  const age = ageDays(asOf, p.listed_at);
  const maturity = maturityFactor(age);
  const implied = Math.max(1, Math.min(cap, Math.round(p.tvl_usd * multiple * growth * maturity)));
  return { implied, multiple, source, growth, maturity, age };
}

// ---- Farm plans ------------------------------------------------------
// Each plan is written for the protocol's own category, chains and TVL
// tier. Every step states what to do, what it costs and how long it
// takes; the numbers are heuristics a farmer can budget with, and the
// plan says so where a figure is an estimate.

const CHAIN_GAS: Record<string, { gas: number; note: string }> = {
  'Ethereum': { gas: 18, note: 'mainnet gas for a deposit plus two claims runs about $18 in a normal week' },
  'Arbitrum': { gas: 1, note: 'Arbitrum gas for the same route is under $1' },
  'Base': { gas: 1, note: 'Base gas for the same route is under $1' },
  'Optimism': { gas: 1, note: 'Optimism gas for the same route is under $1' },
  'Polygon': { gas: 1, note: 'Polygon gas for the same route is under $1' },
  'BSC': { gas: 2, note: 'BSC gas for the same route is about $2' },
  'Avalanche': { gas: 3, note: 'Avalanche gas for the same route is about $3' },
  'Solana': { gas: 1, note: 'Solana fees for the same route are a few cents' },
  'zkSync Era': { gas: 2, note: 'zkSync Era gas for the same route is about $2' },
  'Linea': { gas: 2, note: 'Linea gas for the same route is about $2' },
  'Scroll': { gas: 2, note: 'Scroll gas for the same route is about $2' },
  'Mantle': { gas: 2, note: 'Mantle gas for the same route is about $2' },
  'Blast': { gas: 1, note: 'Blast gas for the same route is under $1' },
  'Sui': { gas: 1, note: 'Sui fees for the same route are a few cents' },
  'Aptos': { gas: 1, note: 'Aptos fees for the same route are a few cents' },
};

function tierOf(tvl: number): { stake: string; stakeUsd: number; weeks: number } {
  if (tvl >= 500_000_000) return { stake: '$10,000-$25,000', stakeUsd: 17_500, weeks: 10 };
  if (tvl >= 100_000_000) return { stake: '$5,000-$10,000', stakeUsd: 7_500, weeks: 8 };
  if (tvl >= 50_000_000) return { stake: '$2,500-$5,000', stakeUsd: 3_750, weeks: 8 };
  if (tvl >= 10_000_000) return { stake: '$1,000-$2,500', stakeUsd: 1_750, weeks: 6 };
  return { stake: '$250-$1,000', stakeUsd: 625, weeks: 6 };
}

const CATEGORY_ACTIONS: Record<string, (name: string) => string> = {
  'Dexs': (n) => `Trade on ${n} itself, not an aggregator: two to three swaps a week in its main pairs, $200-$500 a swap, so the wallet builds real volume history over the season (about $15-$40 a week in fees and slippage).`,
  'Derivatives': (n) => `Open small perpetual positions on ${n} twice a week and close them the same day: $500 margin a trade keeps liquidation risk low while the account builds the volume tiers most launches reward (fees about $10-$25 a week).`,
  'Perpetuals': (n) => `Open small perpetual positions on ${n} twice a week and close them the same day: $500 margin a trade keeps liquidation risk low while the account builds the volume tiers most launches reward (fees about $10-$25 a week).`,
  'Lending': (n) => `Supply the stake to ${n}'s main market and borrow 40-50% against it, then re-supply the loan: the loop doubles the position the points systems count, and keeping the health factor above 1.6 keeps it safe in a 20% drop.`,
  'CDP': (n) => `Open a vault on ${n} at 200% collateral or better and mint its stablecoin, then hold or farm the minted amount: vaults that stay open and healthy for a full season are the record a launch rewards.`,
  'Yield': (n) => `Deposit into ${n}'s flagship vault and leave the position untouched: yield vaults reward time-weighted balances, so one deposit held for the whole season beats ten small ones moved around.`,
  'Yield Aggregator': (n) => `Deposit into ${n}'s flagship vault and leave the position untouched: yield vaults reward time-weighted balances, so one deposit held for the whole season beats ten small ones moved around.`,
  'Farming': (n) => `Stake in ${n}'s longest-running pool rather than the newest incentive pool: the long pool is the one still open at snapshot time, and reward history there is what a launch converts.`,
  'Leveraged Farming': (n) => `Open a 2x leveraged farm on ${n} in its main pair and rebalance weekly: leverage multiplies both the points and the liquidation risk, so 2x with a weekly check is the prudent ceiling (about 30 minutes a week).`,
  'Liquidity Manager': (n) => `Deposit into ${n}'s managed range on its busiest pair and leave it for the season: managed ranges reward capital that stays, and the manager rebalances so the position needs only a monthly check.`,
  'Options': (n) => `Buy or sell one small options contract a week on ${n}, $100-$250 of premium: a steady record of real trades across the season is the usage a launch counts, not one large bet.`,
  'Bridge': (n) => `Bridge the stake through ${n} in both directions once a month, $500-$1,000 a crossing: bridges reward distinct routes and repeat crossings, and the return trip doubles the record for the same capital.`,
  'Launchpad': (n) => `Take part in one launch on ${n} a month at the smallest tier that counts: a record of real allocations, held past the first week, is what later launches on the same pad reward.`,
  'Prediction Market': (n) => `Take small positions on ${n} in five to ten markets a month, $25-$50 each, and let them settle: settled history across many markets is the record a launch rewards, win or lose.`,
  'RWA': (n) => `Hold ${n}'s main real-world-asset product for the whole season rather than trading it: RWA launches reward holders of record at snapshot dates, and the yield pays the waiting cost.`,
  'Chain': (n) => `Be active on the ${n} network itself: bridge in, then use two or three of its native protocols weekly, so the wallet shows the transaction count and active weeks a chain launch measures.`,
};

function defaultAction(name: string): string {
  return `Use ${name}'s core product weekly with the stake, the way a real user would: points and launch allocations follow recorded usage over time, so eight steady weeks beat one large day (about 20 minutes a week).`;
}

export function farmPlan(p: SnapshotProtocol): { steps: string[]; costUsd: number; weeks: number } {
  const tier = tierOf(p.tvl_usd);
  const mainChain = p.chains[0] ?? 'its main chain';
  const gasInfo = CHAIN_GAS[mainChain] ?? { gas: 4, note: `gas on ${mainChain} for the same route is about $4` };
  const moreChains = p.chains.length > 1
    ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}: split the stake 70/30 across the two busiest chains, because multi-chain records are rarer and launches notice them.`
    : '';
  const action = (p.category && CATEGORY_ACTIONS[p.category]) ? CATEGORY_ACTIONS[p.category]!(p.name) : defaultAction(p.name);
  const steps = [
    `Open a fresh wallet for ${p.name} and fund it on ${mainChain} with a stake of ${tier.stake}: a wallet whose history is mostly this protocol reads as a real user, and ${gasInfo.note}.${moreChains}`,
    action,
    `Keep the position live for at least ${tier.weeks} weeks and touch it weekly: nearly every launch snapshot counts active weeks and time-weighted balances, so consistency is worth more than size (total running cost about $${gasInfo.gas * tier.weeks} in gas across the season).`,
    `Join ${p.name}'s official Discord and X list and complete any Galxe or Zealy quests it runs: quest completions are cheap (15-30 minutes each) and several launches have used them as a multiplier or a gate.`,
    `Watch for a points program, a testnet season or a governance forum post from ${p.name}: when one opens, register the same wallet in the first week, because early-season multipliers are the cheapest points a farmer ever earns.`,
    `If a token launches: claim in the first 48 hours, then sell half into the opening liquidity and hold half for 30 days: first-week claimers avoid the claim-site congestion, and a split exit balances the launch spike against the usual first-month dip.`,
    `Risk check before adding more: this plan assumes ${p.name} records no token today, which the snapshot supports but does not prove; keep the stake under 5% of the funds you farm with, and never borrow the stake itself.`,
  ];
  return { steps, costUsd: Math.round(tier.stakeUsd + gasInfo.gas * tier.weeks), weeks: tier.weeks };
}

// ---- Board assembly ---------------------------------------------------

export const BOARD_ROWS = 220;

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const multiples = peerMultiples(snapshot.protocols);
  const maxMcap = Math.max(1, ...snapshot.protocols.map((p) => p.mcap_usd ?? 0));
  const cap = maxMcap * 3;
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const scored: RadarRow[] = [];
  const addRow = (p: SnapshotProtocol, onWatchlist: boolean) => {
    const v = impliedValue(p, snapshot.as_of, multiples, cap);
    const plan = farmPlan(p);
    const peers = snapshot.protocols
      .filter((q) => q.category !== null && q.category === p.category && q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0)
      .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
      .slice(0, 3)
      .map((q) => ({ name: q.name, symbol: q.symbol, mcap_usd: q.mcap_usd!, tvl_usd: q.tvl_usd, ratio: q.mcap_usd! / q.tvl_usd }));
    scored.push({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, change_7d: p.change_7d, age_days: v.age,
      watchlist: onWatchlist, multiple: v.multiple, multiple_source: v.source,
      growth_factor: v.growth, maturity_factor: v.maturity,
      implied_value_usd: v.implied, farm_steps: plan.steps,
      farm_cost_usd: plan.costUsd, farm_weeks: plan.weeks, peers,
    });
  };

  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) addRow(p, true);
  }
  const early = snapshot.protocols
    .filter((p) => isPreToken(p) && !watch.has(p.slug) && !isDerivative(p) && p.tvl_usd >= 5_000_000)
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  for (const p of early) {
    if (scored.length >= BOARD_ROWS) break;
    addRow(p, false);
  }

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
  // Ranks must be unique and value must never rise as rank ascends; the
  // sort already gives that, except exact value ties, which are broken
  // by nudging the later row down a dollar at a time.
  for (let i = 1; i < scored.length; i++) {
    if (scored[i]!.implied_value_usd >= scored[i - 1]!.implied_value_usd) {
      scored[i]!.implied_value_usd = Math.max(1, scored[i - 1]!.implied_value_usd - 1);
    }
  }
  const board: BoardRow[] = scored.map((r, i) => ({
    slug: r.slug, name: r.name, rank: i + 1,
    implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
  }));

  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({ name: p.name, symbol: p.symbol, category: p.category, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, ratio: p.mcap_usd! / p.tvl_usd }));

  const categories = new Set(snapshot.protocols.map((p) => p.category).filter(Boolean)).size;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    generated_from: snapshot.source,
    stats: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter(isPreToken).length,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      global_multiple: multiples.global,
      categories,
    },
    model_notes: [
      'Implied value = TVL x peer multiple x growth factor x maturity factor.',
      'Peer multiple: the median market-cap/TVL of tokenised protocols in the same category (family, then global, as fallback).',
      'Growth factor: 1 + clamp(7-day TVL change, -50%..+100%) / 2, read from the snapshot.',
      'Maturity factor: 0.75 for a new listing, rising to 1.25 at two years tracked, 0.9 when no listing date is recorded.',
      'No protocol name is special-cased anywhere in the model; the same function scores every row.',
    ],
    rows: scored,
    live,
  };
  return { board, radar };
}

/** The dashboard's data as a script the static page loads. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}

/** A board the gate would refuse, described; null when it passes. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row names unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const n = step.trim().length;
      if (n < 20 || n > 600) return `${row.slug} has a farm step of ${n} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing`;
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return 'ranks are not exactly 1..N';
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return 'implied value rises as rank ascends';
  }
  return null;
}
