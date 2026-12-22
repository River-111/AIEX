import { fetchBinanceCandles } from '@/shared/binance/publicRest';
import { priceDigits } from '@/shared/binance/contracts';
import type { CandleBar, SymbolCode } from '@/shared/binance/types';
import type { Position } from '@/shared/paper-engine/paperStore';

const seconds = { '5m': 300, '15m': 900, '1h': 3600, '4h': 14400 };
type Frame = keyof typeof seconds;
type Trend = 'UP' | 'DOWN' | 'FLAT';
export type ReviewFrames = Record<Frame, CandleBar[]>;
export type PositionReview = {
  action: 'HOLD' | 'TRAIL' | 'REDUCE' | 'EXIT';
  reason: string;
  next: string;
  stop?: number;
  bar: number;
  r: number;
  trends: Record<Frame, Trend>;
};

const keys = Object.keys(seconds) as Frame[];
const cache = new Map<SymbolCode, Promise<ReviewFrames | null>>();
let bucket = 0;

async function loadFrames(symbol: SymbolCode, now: number): Promise<ReviewFrames | null> {
  const frames = {} as ReviewFrames;
  await Promise.all(keys.map(async frame => {
    const interval = seconds[frame];
    const current = Math.floor(now / 1000 / interval) * interval;
    const data = await fetchBinanceCandles(symbol, frame, 61);
    const closed = data.filter(c => c.time < current).slice(-60);
    if (closed.length < 48 || closed.some((c, i) =>
      c.time !== current - interval * (closed.length - i) || c.low <= 0 || c.volume < 0
      || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close)
    )) throw new Error('Incomplete review frame');
    frames[frame] = closed;
  }));
  return frames;
}

/** A single request per symbol and cycle shared by the observer and the runner.
 * Failures stay local to the symbol until the next close. */
export function getReviewFrames(symbol: SymbolCode): Promise<ReviewFrames | null> {
  const now = Date.now();
  const period = Math.floor(now / 300_000);
  if (period !== bucket) {
    bucket = period;
    cache.clear();
  }
  if (!cache.has(symbol)) cache.set(symbol, loadFrames(symbol, now).catch(() => null));
  return cache.get(symbol)!;
}

// Require EMA separation relative to recent ranges, plus two confirming closes.
// This keeps small oscillations around a flat average neutral.
function trend(bars: CandleBar[]): Trend {
  let fast = bars[0].close;
  let slow = fast;
  let range = 0;
  for (const [i, bar] of bars.entries()) {
    fast += (bar.close - fast) * 2 / 10;
    slow += (bar.close - slow) * 2 / 22;
    if (i >= bars.length - 14) {
      const prev = bars[i - 1].close;
      range += Math.max(bar.high, prev) - Math.min(bar.low, prev);
    }
  }
  const gap = Math.max(range / 14 * 0.35, slow * 0.0003);
  if (fast > slow + gap && bars.slice(-2).every(c => c.close > slow)) return 'UP';
  if (fast < slow - gap && bars.slice(-2).every(c => c.close < slow)) return 'DOWN';
  return 'FLAT';
}

export function reviewPosition(
  p: Position, price: number, initialStop: number, frames: ReviewFrames,
): PositionReview | null {
  const sign = p.side === 'LONG' ? 1 : -1;
  const unit = (p.entryPrice - initialStop) * sign;
  const currentStop = p.stopLoss;
  if (!currentStop || unit <= 0 || Math.min(price, initialStop, currentStop) <= 0
    || !Number.isFinite(price + unit + currentStop) || (price - currentStop) * sign <= 0
    || (p.takeProfit != null && (p.takeProfit - price) * sign <= 0)
    || keys.some(frame => frames[frame].length < 48)) return null;
  const recent = frames['5m'].at(-1)!;
  const bar = recent.time * 1000;
  const r = (price - p.entryPrice) * sign / unit;
  const trends = {} as PositionReview['trends'];
  for (const frame of keys) trends[frame] = trend(frames[frame]);
  const summary = { trends, bar, r };
  const same = sign > 0 ? 'UP' : 'DOWN';
  const opposite = sign > 0 ? 'DOWN' : 'UP';
  const weakening = trends['5m'] === opposite && trends['15m'] === opposite;
  if (weakening && trends['1h'] === opposite && trends['4h'] === opposite) return {
    ...summary, action: 'EXIT', reason: '四个周期均已转向持仓反方向，原有趋势失效。',
    next: '退出剩余仓位，进入同币种开仓冷却期，不反手追单。',
  };
  if (weakening && !p.management?.reduced) return {
    ...summary, action: 'REDUCE', reason: '5m 和 15m 同时走出反向趋势，长周期尚未一致反转。',
    next: '减去约三分之一，保留原止损。同一仓位只做一次转弱减仓。',
  };
  if (keys.every(frame => trends[frame] === same) && r >= 1) {
    // Anchor protection to the less favorable of the last close and live
    // quote. Never trail on a transient tick above 1R alone.
    const confirmed = Math.min(r, (recent.close - p.entryPrice) * sign / unit);
    const stop = +(p.entryPrice + sign * (confirmed - 0.75) * unit).toFixed(priceDigits(p.symbol, price));
    if (confirmed >= 1 && (stop - currentStop) * sign >= unit * 0.1 && (price - stop) * sign > 0) return {
      ...summary, action: 'TRAIL', stop,
      reason: '四个周期方向一致，5m 收盘和最新成交均达到 +1R。',
      next: '在确认价后留出 0.75R 的回撤空间。止损只收紧，原止盈不变。',
    };
  }
  return {
    ...summary, action: 'HOLD',
    reason: weakening ? '短周期仍然偏弱，本仓已减过一次，避免连续减仓。'
      : '尚未达到新的移损或退出条件，维持当前保护价。',
    next: '下一根 5m 收盘后再判断。若四个周期均反向，退出剩余仓位。',
  };
}
