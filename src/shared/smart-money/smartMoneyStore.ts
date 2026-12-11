import { create } from 'zustand';
import type { SymbolCode } from '@/shared/binance/types';
import type { OrderSide } from '@/shared/paper-engine/paperStore';

export interface SmartMoneyPosition {
  symbol: SymbolCode;
  coin: 'BTC' | 'ETH' | 'SOL';
  side: OrderSide;
  size: number;
  entryPrice: number;
  notionalUsd: number;
  unrealizedPnl: number;
  leverage: number;
}

export interface SmartMoneyTrader {
  address: string;
  displayName: string;
  accountValue: number;
  monthPnl: number;
  monthRoiPct: number;
  allTimePnl: number;
  positions: SmartMoneyPosition[];
}

export interface SymbolConsensus {
  symbol: SymbolCode;
  longCount: number;
  shortCount: number;
  longNotionalUsd: number;
  shortNotionalUsd: number;
  dominantSide: OrderSide | 'NEUTRAL';
  /** 主导方向按真金白银名义价值计算的共识占比 (0 - 100) */
  consensusPct: number;
  topTradersSummary: string;
}

interface LeaderboardRawRow {
  ethAddress: string;
  displayName?: string | null;
  accountValue: string;
  windowPerformances: Array<
    [
      string,
      {
        pnl: string;
        roi: string;
        vlm: string;
      },
    ]
  >;
}

interface ClearinghouseResponse {
  assetPositions?: Array<{
    position?: {
      coin: string;
      szi: string;
      entryPx: string;
      positionValue: string;
      unrealizedPnl: string;
      leverage?: { value?: number };
    };
  }>;
}

const TRACKED_COINS: Record<string, SymbolCode> = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  SOL: 'SOLUSDT',
};

const LB_CACHE_KEY = 'ai-futures-hl-top-traders-v1';
const LB_CACHE_TTL_MS = 10 * 60_000;

function shortAddr(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function getWindowMetric(
  row: LeaderboardRawRow,
  key: 'day' | 'week' | 'month' | 'allTime'
): { pnl: number; roi: number; vlm: number } {
  const found = row.windowPerformances.find(([k]) => k === key);
  if (!found) return { pnl: 0, roi: 0, vlm: 0 };
  return {
    pnl: parseFloat(found[1].pnl) || 0,
    roi: parseFloat(found[1].roi) || 0,
    vlm: parseFloat(found[1].vlm) || 0,
  };
}

function computeConsensus(traders: SmartMoneyTrader[]): Record<SymbolCode, SymbolConsensus> {
  const init = (symbol: SymbolCode): SymbolConsensus => ({
    symbol,
    longCount: 0,
    shortCount: 0,
    longNotionalUsd: 0,
    shortNotionalUsd: 0,
    dominantSide: 'NEUTRAL',
    consensusPct: 50,
    topTradersSummary: '暂无顶级地址持仓',
  });

  const result: Record<SymbolCode, SymbolConsensus> = {
    BTCUSDT: init('BTCUSDT'),
    ETHUSDT: init('ETHUSDT'),
    SOLUSDT: init('SOLUSDT'),
  };

  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const) {
    const bucket = result[sym];
    const contributors: Array<{ name: string; side: OrderSide; notional: number }> = [];

    for (const trader of traders) {
      for (const pos of trader.positions) {
        if (pos.symbol !== sym) continue;
        if (pos.side === 'LONG') {
          bucket.longCount += 1;
          bucket.longNotionalUsd += pos.notionalUsd;
        } else {
          bucket.shortCount += 1;
          bucket.shortNotionalUsd += pos.notionalUsd;
        }
        contributors.push({
          name: trader.displayName,
          side: pos.side,
          notional: pos.notionalUsd,
        });
      }
    }

    const totalNotional = bucket.longNotionalUsd + bucket.shortNotionalUsd;
    if (totalNotional > 0) {
      if (bucket.longNotionalUsd >= bucket.shortNotionalUsd) {
        bucket.dominantSide = 'LONG';
        bucket.consensusPct = Math.round((bucket.longNotionalUsd / totalNotional) * 100);
      } else {
        bucket.dominantSide = 'SHORT';
        bucket.consensusPct = Math.round((bucket.shortNotionalUsd / totalNotional) * 100);
      }
      const topNames = contributors
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 2)
        .map((c) => `${c.name}(${c.side === 'LONG' ? '多' : '空'})`)
        .join('、');
      bucket.topTradersSummary = topNames || '顶级地址活跃';
    }
  }

  return result;
}

interface SmartMoneyState {
  traders: SmartMoneyTrader[];
  consensus: Record<SymbolCode, SymbolConsensus>;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;

  fetchSmartMoney: (forceRefresh?: boolean) => Promise<void>;
}

export const useSmartMoneyStore = create<SmartMoneyState>((set, get) => ({
  traders: [],
  consensus: computeConsensus([]),
  loading: false,
  error: null,
  lastUpdatedAt: null,

  fetchSmartMoney: async (forceRefresh = false) => {
    if (get().loading) return;
    set({ loading: true, error: null });

    try {
      // 1. 获取并筛选 Hyperliquid 月度盈利前 18 名顶级交易员（排行榜文件较大，本地缓存 10 分钟）
      let topCandidates: Array<{
        address: string;
        displayName: string;
        accountValue: number;
        monthPnl: number;
        monthRoiPct: number;
        allTimePnl: number;
      }> = [];

      if (!forceRefresh) {
        try {
          const cachedRaw = localStorage.getItem(LB_CACHE_KEY);
          if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw) as {
              ts: number;
              list: typeof topCandidates;
            };
            if (Date.now() - parsed.ts < LB_CACHE_TTL_MS && parsed.list.length > 0) {
              topCandidates = parsed.list;
            }
          }
        } catch {
          // ignore cache error
        }
      }

      if (topCandidates.length === 0) {
        const lbRes = await fetch('/proxy-hl-leaderboard');
        if (!lbRes.ok) throw new Error(`Hyperliquid leaderboard HTTP ${lbRes.status}`);
        const lbJson = (await lbRes.json()) as { leaderboardRows?: LeaderboardRawRow[] };
        const rows = lbJson.leaderboardRows ?? [];

        topCandidates = rows
          .map((row) => {
            const accVal = parseFloat(row.accountValue) || 0;
            const month = getWindowMetric(row, 'month');
            const allTime = getWindowMetric(row, 'allTime');
            return {
              address: row.ethAddress,
              displayName: row.displayName?.trim() || shortAddr(row.ethAddress),
              accountValue: accVal,
              monthPnl: month.pnl,
              monthRoiPct: +(month.roi * 100).toFixed(1),
              allTimePnl: allTime.pnl,
            };
          })
          // 筛选月度正收益、账户权益 >= 50,000 U、有真实交易活跃度的头部地址
          .filter((r) => r.accountValue >= 50_000 && r.monthPnl > 10_000 && r.monthRoiPct > 3)
          .sort((a, b) => b.monthPnl - a.monthPnl)
          .slice(0, 18);

        try {
          localStorage.setItem(
            LB_CACHE_KEY,
            JSON.stringify({ ts: Date.now(), list: topCandidates })
          );
        } catch {
          // ignore quota error
        }
      }

      // 2. 并发拉取这批顶级交易员此刻的真实链上永续合约持仓 (clearinghouseState)
      const results = await Promise.allSettled(
        topCandidates.map(async (cand): Promise<SmartMoneyTrader> => {
          const res = await fetch('/proxy-hl-info', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'clearinghouseState', user: cand.address }),
          });
          if (!res.ok) return { ...cand, positions: [] };
          const data = (await res.json()) as ClearinghouseResponse;

          const positions: SmartMoneyPosition[] = [];
          for (const wrap of data.assetPositions ?? []) {
            const p = wrap.position;
            if (!p) continue;
            const symbol = TRACKED_COINS[p.coin];
            if (!symbol) continue;
            const szi = parseFloat(p.szi) || 0;
            if (szi === 0) continue;

            positions.push({
              symbol,
              coin: p.coin as 'BTC' | 'ETH' | 'SOL',
              side: szi > 0 ? 'LONG' : 'SHORT',
              size: Math.abs(szi),
              entryPrice: parseFloat(p.entryPx) || 0,
              notionalUsd: Math.abs(parseFloat(p.positionValue) || 0),
              unrealizedPnl: parseFloat(p.unrealizedPnl) || 0,
              leverage: p.leverage?.value ?? 1,
            });
          }

          return { ...cand, positions };
        })
      );

      const traders = results
        .filter((r): r is PromiseFulfilledResult<SmartMoneyTrader> => r.status === 'fulfilled')
        .map((r) => r.value)
        // 优先把当前有 BTC/ETH/SOL 真实活跃持仓的巨鲸排在前面
        .sort((a, b) => b.positions.length - a.positions.length || b.monthPnl - a.monthPnl);

      set({
        traders,
        consensus: computeConsensus(traders),
        loading: false,
        lastUpdatedAt: Date.now(),
      });
    } catch {
      set({
        loading: false,
        error: '无法连接 Hyperliquid 公开接口，请检查网络后点击刷新',
      });
    }
  },
}));
