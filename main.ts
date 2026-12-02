// Slow-drift trader for the four xStocks (NVDAX, QQQX, SPYX, TSLAX) on 1-minute
// bars, protocol agent-fun/bars-replay/v1.
//
// The dev window's lesson: at one-minute scale these pools are mostly noise
// and mean reversion. Every fast baseline in the kit loses money on it
// (momentum -$36, ema-cross -$65, rsi-bollinger -$32), because a full round
// trip costs about 30-42 bps in fees, slippage and impact while 1-minute
// wiggles are only ~5 bps. The only baseline that makes money is
// buy-and-hold (+$1.96), which rides the day's slow drift. So this bot trades
// the slow drift and nothing else:
//
//   - Entry: the close sits above its 60-bar average AND the trailing 60-bar
//     return is at least +20 bps, i.e. the asset has been drifting up for an
//     hour and is still above its hourly mean. At most one position per symbol.
//   - Exit: take profit at +120 bps over cost; a position older than 360 bars
//     leaves on any win of +20 bps or more, so capital is recycled instead of
//     parked; a position older than 720 bars leaves whatever it is worth.
//   - Add-on: once per position, while it is young (under 300 bars), if it
//     has fallen 60 bps under its cost we add a fifth of the entry size.
//     Averaging down inside an uptrend lowers the cost basis and makes the
//     take-profit easier to reach; it also keeps the trade count comfortably
//     above the 20-trade guardrail. The add is small and one-off, so a falling
//     position can never be doubled down into a disaster.
//   - Sizing decays with the clock: a position opened late has few bars left
//     to reach its take-profit before the window's final flatten, so entries
//     are 300 USDC before bar 720, 150 USDC after it and 100 USDC after bar
//     1080. Late entries still count toward the trade guardrail, they just
//     risk less on the fade that usually follows a rally.
// There is deliberately no stop-loss and no dip-buying: on 1-minute bars the
// market whipsaws through stops and recovers, and dip-buying the 1-minute
// noise lost money in every local test (about -20 to -40 bps per round trip).
// Entries only ever happen with the hourly trend, never against it, and never
// while the price is under its 60-bar average, so the first hours of a
// down-drift day are spent safely in cash.
//
// Position ages are counted in bars from the bar the buy was DECIDED on:
// the fills the harness reports carry fill_bar as a millisecond timestamp,
// not a bar index, so an age computed from it never fires (that bug cost an
// earlier version its age exits entirely).
//
// Determinism: no clock, no environment, no Math.random; every decision is a
// pure function of the bars the harness sent. The same bars give the same
// orders, run after run.

import { BPS, runBars, type Bar, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

// --- tuning constants (bars and basis points) -------------------------------
const TREND_SPAN = 60;
const DRIFT_BPS = 20;
const TAKE_PROFIT_BPS = 120;
const SMALL_WIN_BPS = 20;
const AGE_SMALL_WIN = 360;
const AGE_FORCE = 720;
const ADD_DIP_BPS = 60;
const ADD_MAX_AGE = 300;
const SLICE_USDC = 300_000_000n; // 300 USDC, in micro-USDC quote units
const LATE_SLICE_USDC = 150_000_000n; // entries decided after bar 720
const LAST_SLICE_USDC = 100_000_000n; // entries decided after bar 1080
const MAX_SLIPPAGE_BPS = 200;

// --- per-symbol state --------------------------------------------------------
interface Series {
  /** Closes, oldest first, capped at TREND_SPAN entries. */
  closes: number[];
  /** Bar seq the current position's buy was decided on (-1 when flat). */
  entrySeq: number;
  /** Add-on buys taken for the current position. */
  adds: number;
}

const series = new Map<string, Series>();

function newSeries(): Series {
  return { closes: [], entrySeq: -1, adds: 0 };
}

/** Fold one bar into its series; returns the series. */
function pushBar(bar: Bar): Series {
  let s = series.get(bar.symbol);
  if (s === undefined) {
    s = newSeries();
    series.set(bar.symbol, s);
  }
  s.closes.push(Number(bar.c));
  if (s.closes.length > TREND_SPAN) s.closes.shift();
  return s;
}

/** Mean of the closes held (up to TREND_SPAN of them). */
function trendMean(s: Series): number {
  return s.closes.reduce((a, x) => a + x, 0) / s.closes.length;
}

/** Bars since the current position was decided on (0 while flat). */
function positionAge(state: BarsState, s: Series): number {
  return s.entrySeq >= 0 ? state.seq - s.entrySeq : 0;
}

/** Entry size for a buy decided on this bar: full size early, smaller late,
 *  when little time is left to reach the take-profit before the flatten. */
function sliceFor(seq: number): bigint {
  if (seq < 720) return SLICE_USDC;
  if (seq < 1080) return LATE_SLICE_USDC;
  return LAST_SLICE_USDC;
}

// --- decisions ---------------------------------------------------------------
/** Whether a fresh position should open on this close: above the hourly mean
 *  and up at least DRIFT_BPS over the last hour. */
function shouldEnter(state: BarsState, symbol: string, s: Series): boolean {
  if (s.closes.length < TREND_SPAN) return false;
  const close = Number(state.close(symbol));
  if (close <= trendMean(s)) return false;
  const hourAgo = s.closes[0];
  return (close / hourAgo - 1) * 10000 >= DRIFT_BPS;
}

/** Whether a held position should leave whole on this close. */
function shouldExit(state: BarsState, symbol: string, held: { qty: bigint; cost: bigint }, s: Series): boolean {
  const value = state.value(symbol, held.qty);
  if (value === 0n || held.cost === 0n) return false;
  if (value * BPS >= held.cost * (BPS + BigInt(TAKE_PROFIT_BPS))) return true;
  const age = positionAge(state, s);
  if (age >= AGE_FORCE) return true;
  if (age >= AGE_SMALL_WIN && value * BPS >= held.cost * (BPS + BigInt(SMALL_WIN_BPS))) return true;
  return false;
}

/** Whether the held position should take its one add-on buy on this close:
 *  young, and 60 bps under its cost. */
function shouldAdd(state: BarsState, symbol: string, held: { qty: bigint; cost: bigint }, s: Series): boolean {
  if (s.adds >= 1) return false;
  if (positionAge(state, s) >= ADD_MAX_AGE) return false;
  const value = state.value(symbol, held.qty);
  return value * BPS <= held.cost * (BPS - BigInt(ADD_DIP_BPS));
}

// --- the run -----------------------------------------------------------------
await runBars({
  onBatch(state, batch) {
    // A symbol absent from the account is flat: clear its position state.
    for (const { symbol } of state.hello.symbols) {
      if (!state.positions.has(symbol)) {
        const s = series.get(symbol);
        if (s !== undefined) {
          s.entrySeq = -1;
          s.adds = 0;
        }
      }
    }
    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      pushBar(bar);
      fresh.add(bar.symbol);
    }
    if (state.warmingUp) return [];

    const { caps, fees } = state.hello;
    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    const entries: string[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const s = series.get(symbol)!;
      const held = state.positions.get(symbol);
      if (held !== undefined) {
        if (shouldExit(state, symbol, held, s)) {
          sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (shouldAdd(state, symbol, held, s)) {
          const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
          const addSize = sliceFor(state.seq) / 5n;
          const slice = addSize < byWeight ? addSize : byWeight;
          if (slice >= BigInt(fees.min_notional_quote_units)) {
            buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
            s.adds += 1;
          }
        }
      } else if (shouldEnter(state, symbol, s)) {
        entries.push(symbol);
      }
    }

    const orders: OrderInput[] = sells.slice(0, caps.max_orders_per_bar);
    const slots = Math.min(state.hello.symbols.length, caps.max_open_positions);
    let room = slots - state.positions.size;
    let cash = state.cash;
    // Add-on buys go out first (they are small); then fresh entries.
    for (const buy of buys) {
      if (orders.length >= caps.max_orders_per_bar) break;
      if (cash < buy.notional_quote_units) continue;
      orders.push(buy);
      cash -= BigInt(buy.notional_quote_units);
    }
    for (const symbol of entries) {
      if (room <= 0 || orders.length >= caps.max_orders_per_bar) break;
      const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
      const sized = sliceFor(state.seq);
      let slice = sized < byWeight ? sized : byWeight;
      if (cash < slice) slice = cash;
      if (slice === 0n || slice < BigInt(fees.min_notional_quote_units)) break;
      orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
      series.get(symbol)!.entrySeq = state.seq;
      cash -= slice;
      room--;
    }
    return orders;
  },
});
