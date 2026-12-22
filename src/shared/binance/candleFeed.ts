import { saveSnapshot } from './displayCache';
import { restDelay, fetchBinanceCandles, type BinanceChartInterval } from './publicRest';
import type { CandleBar, MarketTrade } from './types';

const LIMIT = 200;
const seconds = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
type Event = 'snapshot' | 'update' | 'stale' | 'unavailable';
type Listener = (bars: CandleBar[], event: Event) => void;
interface Channel {
  symbol: string;
  interval: BinanceChartInterval;
  bars: CandleBar[];
  listeners: Set<Listener>;
  request?: AbortController;
  retry?: ReturnType<typeof setTimeout>;
  stale?: boolean;
  liveBarTime?: number;
}

const channels = new Map<string, Channel>();
const observers = new Set<() => void>();
let online = false;

// One history request per (symbol, interval), including when both charts need 1m.
function snapshotState(channel: Channel): Event {
  if (!channel.bars.length) return 'unavailable';
  return online && !channel.stale ? 'snapshot' : 'stale';
}

function emit(channel: Channel, event: Event = snapshotState(channel)) {
  for (const listener of channel.listeners) {
    try { listener(channel.bars, event); } catch (err) { console.error('K 线显示失败', err); }
  }
}

async function refresh(channel: Channel) {
  if (channel.request || !channel.listeners.size) return;
  clearTimeout(channel.retry);
  const request = new AbortController();
  channel.request = request;
  const before = channel.bars.at(-1);
  try {
    const snapshot = await fetchBinanceCandles(channel.symbol, channel.interval, LIMIT, request.signal);
    if (request.signal.aborted) return;
    const last = snapshot.at(-1)!;
    // The REST tail can lag the socket even when no tick arrived during this request.
    // After bootstrap the ordered stream owns the live bar. REST corrects historical bars and volume.
    for (const bar of channel.bars) {
      if (bar.time > last.time) snapshot.push(bar);
      else if (bar.time === last.time) {
        const coversRange = last.high >= bar.high && last.low <= bar.low;
        if (channel.liveBarTime === bar.time) {
          const live = online && channel.stale === false;
          last.high = live ? bar.high : Math.max(last.high, bar.high);
          last.low = live ? bar.low : Math.min(last.low, bar.low);
          last.close = bar.close;
        }
        if (!coversRange || bar !== before) last.volume = Math.max(last.volume, bar.volume);
      }
    }
    channel.bars = snapshot.slice(-LIMIT);
    saveSnapshot('chart-history:' + channel.symbol + ':' + channel.interval, channel.bars);
    channel.stale = false;
    emit(channel);
  } catch {
    if (request.signal.aborted) return;
    channel.stale = true;
    const wait = restDelay();
    if (wait) channel.retry = setTimeout(() => void refresh(channel), wait + 100);
    emit(channel);
  } finally {
    if (channel.request === request) channel.request = undefined;
  }
}

export function subscribeCandles(symbol: string, interval: BinanceChartInterval, listener: Listener) {
  const key = symbol + ':' + interval;
  const channel: Channel = channels.get(key) ?? { symbol, interval, bars: [], listeners: new Set() };
  channels.set(key, channel);
  channel.listeners.add(listener);
  if (channel.bars.length) listener(channel.bars, snapshotState(channel));
  if (channel.listeners.size === 1) {
    observers.forEach(notify => notify());
    void refresh(channel);
  }
  return () => {
    channel.listeners.delete(listener);
    if (channel.listeners.size) return;
    clearTimeout(channel.retry);
    channel.request?.abort();
    channel.request = undefined;
    channel.stale = true;
    channel.liveBarTime = undefined;
    observers.forEach(notify => notify());
  };
}

/** Live subscribers only. Never promote a cached display snapshot to a trading input. */
export function liveCandles(symbol: string, interval: BinanceChartInterval) {
  const channel = channels.get(symbol + ':' + interval);
  if (channel?.listeners.size && snapshotState(channel) === 'snapshot') return channel.bars;
}

export function watchCandleSymbols(listener: (symbols: Set<string>) => void) {
  const notify = () => listener(new Set([...channels.values()].filter(c => c.listeners.size).map(c => c.symbol)));
  observers.add(notify);
  notify();
  return () => { observers.delete(notify); };
}

export function refreshCandles() {
  channels.forEach(c => { if (c.listeners.size) void refresh(c); });
}

export function setFeedConnected(connected: boolean) {
  if (online === connected) return;
  online = connected;
  for (const c of channels.values()) {
    if (c.listeners.size && c.bars.length) emit(c);
  }
}

export function applyCandleTrades(symbol: string, trades: MarketTrade[]) {
  for (const c of channels.values()) {
    if (c.symbol !== symbol || !c.listeners.size) continue;
    const step = seconds[c.interval];
    const bars = c.bars.slice();
    const first = !bars.length;
    for (const trade of trades) {
      const time = Math.floor(trade.time / (step * 1000)) * step;
      const last = bars.at(-1);
      if (last && time < last.time) continue;
      c.liveBarTime = time;
      const p = trade.price;
      if (!last || last.time < time) {
        bars.push({ time, open: p, high: p, low: p, close: p, volume: trade.qty });
      } else if (last.time === time) {
        bars[bars.length - 1] = {
          time, open: last.open, high: Math.max(last.high, p), low: Math.min(last.low, p),
          close: p, volume: last.volume + trade.qty,
        };
      }
    }
    c.bars = bars.length > LIMIT ? bars.slice(-LIMIT) : bars;
    // Avoid fitting a one-candle chart while the first history request is in flight.
    if (c.request && c.stale === undefined) continue;
    if (first || trades.length > 1) emit(c);
    else emit(c, 'update');
  }
}
