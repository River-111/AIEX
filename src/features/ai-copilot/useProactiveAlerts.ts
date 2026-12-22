import { useDepthAlerts } from '@/shared/layout/depthAlerts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { formatPrice } from '@/shared/lib/cn';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { computeLiquidityPools, detectSweepEvents, useSniperStore } from '@/shared/sniper/sniperQuant';
import type { SymbolCode } from '@/shared/binance/types';

export type WhisperLevel = 'info' | 'watch' | 'move' | 'risk';
export type WhisperCategory = 'welcome' | 'momentum' | 'liquidity' | 'orderbook' | 'position';

interface WhisperSignal {
  id: string;
  category: WhisperCategory;
  badge: string;
  symbol: string;
  level: WhisperLevel;
  /** Separate opposite sides and different positions when counting displayed signals. */
  direction?: string;
  headline: string;
  detail: string;
  /** 与提示同时截取，不能把之后变化的深度叠加到旧的判断上。 */
  book?: { bidPct: number; askPct: number; imbalance: string };
  createdAt: number;
  actions: { label: string; prompt: string; draw?: boolean }[];
}

export interface ProactiveWhisper extends WhisperSignal {
  occurrence: number;
}

const drawLevels = { label: '画支撑压力', prompt: '画出关键支撑位和压力位', draw: true };

const MUTE_KEY = 'toobit-ai-whisper-muted';
const GLOBAL_COOLDOWN_MS = 16_000;
const AUTO_DISMISS_MS = 11_000;
const CATEGORY_COOLDOWN_MS: Record<WhisperCategory, number> = {
  welcome: 86_400_000,
  momentum: 42_000,
  liquidity: 55_000,
  orderbook: 50_000,
  position: 90_000,
};

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function formatPointDelta(symbol: SymbolCode, delta: number): string {
  const abs = Math.abs(delta);
  const sign = delta >= 0 ? '+' : '-';
  if (symbol === 'BTCUSDT') return `${sign}${Math.round(abs)} 点`;
  if (symbol === 'ETHUSDT') return `${sign}${abs.toFixed(1)} 点`;
  return `${sign}${abs.toFixed(2)} 点`;
}

export function useProactiveAlerts(enabled: boolean, pausedByDialog: boolean) {
  const [whisper, setWhisper] = useState<ProactiveWhisper | null>(null);
  const [muted, setMutedState] = useState<boolean>(readMuted);
  const [paused, setPaused] = useState(false);

  const historyRef = useRef<Map<SymbolCode, { t: number; p: number }[]>>(new Map());
  const occurrences = useRef(new Map<string, number>());
  const lastGlobalAtRef = useRef(0);
  const lastCatAtRef = useRef<Partial<Record<WhisperCategory, number>>>({});
  const welcomeSentRef = useRef(false);
  const seenSweepRef = useRef<string | null>(null);
  const remainingMs = useRef(AUTO_DISMISS_MS);

  const setMuted = useCallback((next: boolean) => {
    setMutedState(next);
    if (next) setWhisper(null);
    try {
      localStorage.setItem(MUTE_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  const dismiss = useCallback(() => {
    setWhisper(null);
  }, []);

  // 鼠标或键盘正在读卡时保留剩余时间，退出后继续计时。
  useEffect(() => {
    if (!whisper) return;
    if (pausedByDialog || !enabled) {
      setWhisper(null);
      return;
    }
    if (paused) return;
    const start = performance.now();
    const timer = window.setTimeout(dismiss, remainingMs.current);
    return () => {
      window.clearTimeout(timer);
      remainingMs.current = Math.max(0, remainingMs.current - (performance.now() - start));
    };
  }, [whisper, paused, pausedByDialog, enabled, dismiss]);

  // 轻量 2.5s 轮询盘面、止损池、盘口与持仓，零高频重渲染开销
  useEffect(() => {
    if (!enabled || muted || pausedByDialog) return;

    const pushIfAllowed = (candidate: WhisperSignal, now: number) => {
      const catLast = lastCatAtRef.current[candidate.category] ?? 0;
      if (now - catLast < CATEGORY_COOLDOWN_MS[candidate.category]) return false;
      if (now - lastGlobalAtRef.current < GLOBAL_COOLDOWN_MS) {
        return false;
      }
      welcomeSentRef.current = true;
      remainingMs.current = AUTO_DISMISS_MS;
      setPaused(false);
      lastGlobalAtRef.current = now;
      lastCatAtRef.current[candidate.category] = now;
      const key = [candidate.symbol, candidate.badge, candidate.direction].join(':');
      const occurrence = (occurrences.current.get(key) ?? 0) + 1;
      occurrences.current.set(key, occurrence);
      setWhisper({ ...candidate, occurrence });
      return true;
    };

    const tick = () => {
      const now = Date.now();
      const market = useMarketStore.getState();
      const symbol = market.activeSymbol;
      const coin = symbol.slice(0, -4);
      const ticker = market.tickers[symbol];
      const livePrice = ticker?.lastPrice;
      if (!Number.isFinite(livePrice) || livePrice <= 0) return;

      // 记录近 60s 价格滑动样本
      const list = historyRef.current.get(symbol) ?? [];
      list.push({ t: now, p: livePrice });
      const cutoff = now - 60_000;
      while (list.length > 2 && list[0].t < cutoff) list.shift();
      historyRef.current.set(symbol, list);
      if (whisper) return;

      // 1. 持仓风控预警 / 浮盈保护（最高优先级）
      const positions = usePaperStore.getState().positions;
      for (const pos of positions) {
        const posTicker = market.tickers[pos.symbol];
        const mark = posTicker?.markPrice || posTicker?.lastPrice;
        if (!mark || !Number.isFinite(mark)) continue;
        const m = calcPositionMetrics(pos, mark);
        const posCoin = pos.symbol.slice(0, -4);
        const dirText = pos.side === 'LONG' ? '多单' : '空单';
        if (m.roePercent >= 18) {
          if (
            pushIfAllowed(
              {
                id: `pos-tp-${pos.id}-${now}`,
                category: 'position',
                badge: '浮盈保护',
                symbol: posCoin,
                level: 'watch',
                direction: pos.id,
                headline: `${posCoin} ${dirText}浮盈 +${m.roePercent.toFixed(1)}%`,
                detail: `当前未实现盈亏 +$${m.unrealizedPnl.toFixed(1)}，可评估上移保本止损锁定利润。`,
                createdAt: now,
                actions: [
                  { label: '评估止盈止损', prompt: '帮我分析当前持仓的风险与止损位' },
                ],
              },
              now,
            )
          ) {
            return;
          }
        } else if (m.roePercent <= -14) {
          if (
            pushIfAllowed(
              {
                id: `pos-sl-${pos.id}-${now}`,
                category: 'position',
                badge: '持仓风控',
                symbol: posCoin,
                level: 'risk',
                direction: pos.id,
                headline: `${posCoin} ${dirText}浮亏 ${m.roePercent.toFixed(1)}%`,
                detail: `浮亏 $${Math.abs(m.unrealizedPnl).toFixed(1)}，请核查强平距离与止损位。`,
                createdAt: now,
                actions: [
                  { label: '诊断风险', prompt: '帮我分析当前持仓的风险与止损位' },
                ],
              },
              now,
            )
          ) {
            return;
          }
        }
      }

      // 2. 短时急拉 / 急跌异动脉冲（近 60 秒内涨跌幅 >= 0.22%）
      if (list.length >= 4) {
        const oldest = list[0];
        if (now - oldest.t >= 12_000) {
          const delta = livePrice - oldest.p;
          const pct = (delta / oldest.p) * 100;
          if (Math.abs(pct) >= 0.22) {
            const up = delta >= 0;
            if (
              pushIfAllowed(
                {
                  id: `mom-${symbol}-${now}`,
                  category: 'momentum',
                  badge: up ? '短线急拉' : '短线急跌',
                  symbol: coin,
                  level: 'move',
                  headline: `${coin} 短时${up ? '上涨' : '下跌'} ${formatPointDelta(symbol, delta)} (${up ? '+' : ''}${pct.toFixed(2)}%)`,
                  detail: `现价 ${formatPrice(livePrice, symbol)}，短线波动放大，可一键查看资金归因。`,
                  createdAt: now,
                  actions: [
                    { label: '分析原因', prompt: '分析当前走势是空头平仓还是新增多头推动，并标注依据' },
                    drawLevels,
                  ],
                },
                now,
              )
            ) {
              return;
            }
          }
        }
      }

      // 3. 扫损插针确认 / 逼近 100x 止损池
      const bars = useSniperStore.getState().bars;
      if (bars.length >= 16) {
        const sweeps = detectSweepEvents(bars);
        const latestSweep = sweeps.at(-1);
        if (latestSweep && bars.length - 1 - latestSweep.barIndex <= 1) {
          const key = `${symbol}-${latestSweep.time}-${latestSweep.type}`;
          if (seenSweepRef.current !== key) {
            seenSweepRef.current = key;
            const isBull = latestSweep.type === 'BULL_SWEEP';
            if (
              pushIfAllowed(
                {
                  id: `sweep-${key}`,
                  category: 'liquidity',
                  badge: isBull ? '猎多扫损' : '猎空扫损',
                  symbol: coin,
                  level: 'move',
                  headline: `${coin} ${isBull ? '向下插针扫损后快速收回' : '向上冲高扫空后迅速回落'}`,
                  detail: `刺穿 ${formatPrice(latestSweep.sweptLevel, symbol)}，影线占比 ${Math.round(latestSweep.wickRatio * 100)}%，留意反转机会。`,
                  createdAt: now,
                  actions: [
                    { label: '解读异动', prompt: '分析当前走势是空头平仓还是新增多头推动，并标注依据' },
                    drawLevels,
                  ],
                },
                now,
              )
            ) {
              return;
            }
          }
        }

        const pools = computeLiquidityPools(bars, livePrice, ticker.volume24hUsd ?? 0);
        const nearest100 = pools
          .filter((p) => p.leverage === 100)
          .sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))[0];
        if (nearest100 && Math.abs(nearest100.distancePct) <= 0.48) {
          const isShort = nearest100.side === 'SHORT_LIQ';
          if (
            pushIfAllowed(
              {
                id: `pool-${symbol}-${now}`,
                category: 'liquidity',
                badge: '止损池逼近',
                symbol: coin,
                level: 'risk',
                direction: nearest100.side,
                headline: `${coin} 逼近${isShort ? '上方空单' : '下方多单'} 100x 止损池`,
                detail: `目标池 ${formatPrice(nearest100.price, symbol)}（距现价 ${isShort ? '+' : ''}${nearest100.distancePct.toFixed(2)}%），警惕插针扫损。`,
                createdAt: now,
                actions: [
                  drawLevels,
                  { label: '研判方向', prompt: '分析当前走势是空头平仓还是新增多头推动，并标注依据' },
                ],
              },
              now,
            )
          ) {
            return;
          }
        }
      }

      const change = useDepthAlerts.getState()[symbol];
      if (change && Math.abs(now-change.time)<15000) {
        const side = change.side==='buy' ? '买盘' : '卖盘';
        const detail = `${change.price} 挂量 ${change.before} → ${change.after} ${coin}`;
        const evidence = change.matched ? `同期同价对手成交采样 ${change.matched} ${coin}` : '未采到同价对手成交';
        if (pushIfAllowed({
          id: `depth-${symbol}-${change.time}`, category:'orderbook', badge:'大单异动',
          symbol:coin, level:'watch', direction:change.side==='buy'?'bid':'ask',
          headline:`${coin} ${side}${change.kind}`, detail, createdAt:change.time,
          actions:[{label:'解读异动',prompt:`${symbol} 在 ${new Date(change.time).toISOString()} 的盘口快照显示${side}${change.kind}，${detail}，${evidence}。请结合当前主图解释可能原因和采样局限，不能断言单笔撤单或交易意图。`}]
        },now)) return;
      }

      // 4. 盘口深度墙剧烈失衡
      const levels = Math.min(12, market.bids.length, market.asks.length);
      const bidDepth = market.bids.slice(0, levels).reduce((sum, l) => sum + l.price * l.qty, 0);
      const askDepth = market.asks.slice(0, levels).reduce((sum, l) => sum + l.price * l.qty, 0);
      const totalDepth = bidDepth + askDepth;
      if (totalDepth > 0) {
        const imb = ((bidDepth - askDepth) / totalDepth) * 100;
        if (Math.abs(imb) >= 34) {
          const bidHeavy = imb > 0;
          const bidPct = Math.round(bidDepth / totalDepth * 1000) / 10;
          const askPct = Number((100 - bidPct).toFixed(1));
          const imbalance = `${bidHeavy ? '+' : ''}${imb.toFixed(0)}%`;
          if (
            pushIfAllowed(
              {
                id: `book-${symbol}-${now}`,
                category: 'orderbook',
                badge: '盘口失衡',
                symbol: coin,
                level: 'watch',
                direction: bidHeavy ? 'bid' : 'ask',
                headline: bidHeavy ? `${coin} 买盘占优，前 ${levels} 档失衡` : `${coin} 卖盘占优，前 ${levels} 档失衡`,
                detail: bidHeavy ? '下方承接较强' : '短线上攻承压',
                book: { bidPct, askPct, imbalance },
                createdAt: now,
                actions: [
                  {
                    label: '解读盘口',
                    prompt: `${coin} 提醒触发时，前 ${levels} 档挂单金额中买盘占 ${bidPct}%，卖盘占 ${askPct}%，失衡 ${imbalance}。请结合当前走势分析成交是否支持这一盘口信号，并标注依据。`,
                  },
                ],
              },
              now,
            )
          ) {
            return;
          }
        }
      }
    };

    // 首次进入页面 ~3.5 秒给出一条克制的开盘盘面简报，让用户立即感知 AI 哨兵在实时盯盘
    const welcomeTimer = window.setTimeout(() => {
      if (welcomeSentRef.current) return;
      const market = useMarketStore.getState();
      const symbol = market.activeSymbol;
      const coin = symbol.slice(0, -4);
      const ticker = market.tickers[symbol];
      if (!ticker || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) return;
      const pct = ticker.priceChangePercent ?? 0;
      const up = pct >= 0;
      pushIfAllowed(
        {
          id: `welcome-${symbol}`,
          category: 'welcome',
          badge: '实时盯盘',
          symbol: coin,
          level: 'info',
          headline: `${coin} 现价 ${formatPrice(ticker.lastPrice, symbol)} (${up ? '+' : ''}${pct.toFixed(2)}%)`,
          detail: '我会留意价格异动、盘口变化和持仓风险。',
          createdAt: Date.now(),
          actions: [
            drawLevels,
            { label: '解读当前走势', prompt: '分析当前走势是空头平仓还是新增多头推动，并标注依据' },
          ],
        },
        Date.now(),
      );
    }, 3500);

    const intervalId = window.setInterval(tick, 2500);
    return () => {
      window.clearTimeout(welcomeTimer);
      window.clearInterval(intervalId);
    };
  }, [enabled, muted, pausedByDialog, whisper]);

  return {
    whisper: pausedByDialog || muted ? null : whisper,
    muted,
    setMuted,
    dismiss,
    setPaused,
  };
}
