import { fetchBinanceCandles } from '@/shared/binance/publicRest';
import type { CandleBar, SymbolCode } from '@/shared/binance/types';
import type { NewsItem } from '@/shared/news-feed/newsStore';

import { useMarketStore } from '@/shared/binance/marketStore';
const TRACKED_SYMBOLS: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

async function fetchBinance15mKlines(symbol: SymbolCode): Promise<CandleBar[]> {
  return fetchBinanceCandles(symbol, '15m', 100);
}

function calcEmaLast(values: number[], period: number): number {
  if (values.length === 0) return NaN;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcRsiLast(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgGain += d;
    else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcAtrPct(candles: CandleBar[], period = 14): number {
  if (candles.length < period + 1) return NaN;
  const slice = candles.slice(-period - 1);
  let sum = 0;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i];
    const prev = slice[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    sum += tr;
  }
  const atr = sum / period;
  const lastClose = slice[slice.length - 1].close;
  return (atr / lastClose) * 100;
}

export interface TechSignalResult {
  symbol: SymbolCode;
  dedupKey: string;
  signalItem: NewsItem;
  summaryText: string;
}

/**
 * 扫描 当前合约及 BTC/ETH/SOL 币安 15m 实时 K 线与多指标（EMA20/50/100、RSI14、布林带、ATR、量比），
 * 仅在已收盘的 K 线上识别结构，再用同币种的分钟线与盘口复核。
 */
export async function scanTechnicalSignals(): Promise<TechSignalResult[]> {
  const results: TechSignalResult[] = [];

  const settled = await Promise.allSettled(
    [...new Set([...TRACKED_SYMBOLS, useMarketStore.getState().activeSymbol])].map(async (symbol) => {
      const all = await fetchBinance15mKlines(symbol);
      // 取倒数第 2 根（刚收盘确认的 15m K 线），避免盘中假闪烁
      const interval = 15 * 60;
      const currentBar = Math.floor(Date.now() / 1000 / interval) * interval;
      if (all.length < 60 || all.some((bar, i) => bar.time !== currentBar - (all.length - 1 - i) * interval)) return null;
      const closed = all.slice(0, -1);
      const bar = closed[closed.length - 1];
      const closes = closed.map((c) => c.close);
      const volumes = closed.map((c) => c.volume);

      const ema20 = calcEmaLast(closes, 20);
      const ema50 = calcEmaLast(closes, 50);
      const ema100 = calcEmaLast(closes, 100);
      const rsi14 = calcRsiLast(closes, 14);
      const atrPct = calcAtrPct(closed, 14);
      if (!Number.isFinite(atrPct) || atrPct <= 0) return null;

      const volSlice = volumes.slice(-21, -1);
      const avgVol = volSlice.reduce((a, b) => a + b, 0) / Math.max(1, volSlice.length);
      const volRatio = bar.volume / Math.max(avgVol, 1e-6);

      // 20 期布林带 (2.0σ)
      const bbSlice = closes.slice(-20);
      const bbMid = bbSlice.reduce((a, b) => a + b, 0) / bbSlice.length;
      const bbStd = Math.sqrt(
        bbSlice.reduce((a, b) => a + (b - bbMid) ** 2, 0) / bbSlice.length
      );
      const bbUpper = bbMid + 2.0 * bbStd;
      const bbLower = bbMid - 2.0 * bbStd;

      // 近 15 根高低点
      const prev15 = closed.slice(-16, -1);
      const hh15 = Math.max(...prev15.map((c) => c.high));
      const ll15 = Math.min(...prev15.map((c) => c.low));

      let side: 'BULLISH' | 'BEARISH' | null = null;
      let pattern = '';
      let importance = 78;

      // 1. 顺大势回踩 EMA20 企稳（回测表现最稳健的结构）
      const upTrend = ema20 > ema50 && ema50 > ema100 * 0.999;
      const downTrend = ema20 < ema50 && ema50 < ema100 * 1.001;
      if (
        upTrend &&
        bar.low <= ema20 * 1.003 &&
        bar.close > ema20 &&
        bar.close > bar.open &&
        rsi14 >= 42 &&
        rsi14 <= 66
      ) {
        side = 'BULLISH';
        pattern = '15m 顺大势回踩 EMA20 企稳收阳';
        importance = 82;
      } else if (
        downTrend &&
        bar.high >= ema20 * 0.997 &&
        bar.close < ema20 &&
        bar.close < bar.open &&
        rsi14 >= 34 &&
        rsi14 <= 58
      ) {
        side = 'BEARISH';
        pattern = '15m 顺大势反抽 EMA20 承压收阴';
        importance = 82;
      }
      // 2. 放量突破 15 根高低点
      else if (bar.close > ema50 && bar.close > hh15 && volRatio >= 1.35) {
        side = 'BULLISH';
        pattern = `15m 放量突破前高 (量比 ${volRatio.toFixed(1)}x)`;
        importance = 84;
      } else if (bar.close < ema50 && bar.close < ll15 && volRatio >= 1.35) {
        side = 'BEARISH';
        pattern = `15m 放量跌破前低 (量比 ${volRatio.toFixed(1)}x)`;
        importance = 84;
      }
      // 3. 布林带极值 + RSI 超买超卖反转
      else if (bar.low < bbLower && rsi14 <= 31 && bar.close > bar.open) {
        side = 'BULLISH';
        pattern = `15m 击穿布林下轨 + RSI ${rsi14.toFixed(0)} 超卖企稳`;
        importance = 80;
      } else if (bar.high > bbUpper && rsi14 >= 69 && bar.close < bar.open) {
        side = 'BEARISH';
        pattern = `15m 冲破布林上轨 + RSI ${rsi14.toFixed(0)} 超买回落`;
        importance = 80;
      }

      if (!side) return null;

      const coin = symbol.replace('USDT', '');
      const metricsStr = `EMA20=${ema20.toFixed(1)} EMA50=${ema50.toFixed(1)} RSI=${rsi14.toFixed(0)} ATR=${atrPct.toFixed(2)}% 量比=${volRatio.toFixed(1)}x`;
      const title = `[K线指标] ${coin} ${pattern}（${metricsStr}）`;
      const dedupKey = `tech-15m-${symbol}-${bar.time}`;

      const signalItem: NewsItem = {
        id: dedupKey,
        tag: 'CRYPTO',
        category: 'CRYPTO',
        title,
        titleZh: title,
        link: '',
        source: 'K线指标',
        sentiment: side,
        importance,
        volatilityTier: importance >= 82 ? 'EXTREME' : 'HIGH',
        impactBreakdown: `15 分钟已收盘 K 线 · 均线回踩或反抽 82 分，放量突破 84 分，布林带反转 80 分。`,
        scoringDetails: [
          `开 / 高 / 低 / 收 · ${bar.open} / ${bar.high} / ${bar.low} / ${bar.close}`,
          importance === 84
            ? `前 15 根高低点 ${hh15} / ${ll15}，EMA50 ${+ema50.toPrecision(7)}，量比 ${volRatio.toFixed(3)} ≥ 1.35。`
            : importance === 82
              ? `EMA20 / 50 / 100 · ${[ema20, ema50, ema100].map(n => +n.toPrecision(7)).join(' / ')}，RSI ${rsi14.toFixed(2)}（${side === 'BULLISH' ? '42–66' : '34–58'}）。`
              : `布林带上轨 / 下轨 · ${+bbUpper.toPrecision(7)} / ${+bbLower.toPrecision(7)}，RSI ${rsi14.toFixed(2)} ${side === 'BULLISH' ? '≤ 31' : '≥ 69'}。`,
        ],
        impactScore: Number((importance / 10).toFixed(1)),
        symbols: [symbol],
        publishedAt: Date.now(),
      };

      return {
        symbol,
        dedupKey,
        signalItem,
        summaryText: `${pattern} · RSI ${rsi14.toFixed(0)} · 量比 ${volRatio.toFixed(1)}x`,
      } satisfies TechSignalResult;
    })
  );

  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) {
      results.push(r.value);
    }
  }
  return results;
}
