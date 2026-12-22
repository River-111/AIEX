import { PanelSkeleton, SkeletonLine } from '@/shared/ui/PanelSkeleton';
import { useStore } from 'zustand';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CoinIcon } from './CoinIcon';
import { quotePrice } from './quotePrice';
import type { Editor } from './workflowLibrary';
import { DeskPanels } from './DeskPanels';
import type { DeskLayout } from './deskLayout';
import { AssetDetail, assetSources } from './AssetDetail';
import { AssetNews } from './AssetNews';
import { useEffect, useState, type ReactNode } from 'react';
import { Search, Star } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { readSnapshot, saveSnapshot } from '@/shared/binance/displayCache';
import { fetchBinancePublicJson, restDelay } from '@/shared/binance/publicRest';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { cn } from '@/shared/lib/cn';
import { MarketSummary, useSnapshots } from './OtherMarkets';
import { CashTradingPanel } from './CashTradingPanel';
import { CRYPTO_ASSETS, SPOT_ASSETS, STOCK_ASSETS, type ChartAsset } from './chartAssets';

const categories = { crypto: '永续合约', spot: '现货', stock: '股票' };
const markets = { crypto: CRYPTO_ASSETS, spot: SPOT_ASSETS, stock: STOCK_ASSETS };
const profiles: Record<string, string> = {
  BTC: '比特币采用工作量证明机制，支持点对点价值转移。BTC 是比特币网络的原生资产。',
  ETH: '以太坊是支持智能合约的区块链。ETH 用于支付网络手续费及验证者质押。',
  SOL: 'Solana 是面向高吞吐量应用的公链。SOL 用于支付交易费用与质押。',
  BNB: 'BNB 是 BNB Chain 生态的原生资产，可用于支付链上手续费和参与质押。',
  XRP: 'XRP 是 XRP Ledger 的原生资产，可用于跨币种支付与结算。',
  DOGE: '狗狗币采用工作量证明机制，常用于社区打赏与小额支付。',
  ADA: 'ADA 是 Cardano 的原生资产，用于转账、委托质押与治理。',
  AVAX: 'AVAX 用于支付 Avalanche 网络手续费，也可用于验证者质押。',
  LINK: 'Chainlink 将链外数据接入智能合约，LINK 用于服务支付和质押。',
  UNI: 'UNI 是 Uniswap 协议的治理代币，持有者可参与提案与投票。',
  SUI: 'Sui 采用面向对象的数据模型，SUI 用于支付网络费用与质押。',
};
type Quote = {
  lastPrice: number;
  high24h: number;
  low24h: number;
  priceChangePercent: number;
  volume24hUsd: number;
};
type Row = {
  symbol: string;
  lastPrice: string;
  highPrice: string;
  lowPrice: string;
  priceChangePercent: string;
  quoteVolume: string;
};
const volume = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const shortVolume = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const favoriteKey = 'market-favorites-v1';

/**
 * 点击「市场」列表星标收藏时，沿二次贝塞尔弧线飞向「自选」页签并在抵达瞬间触发弹性放大反馈
 */
function flyStarToFavorites(sourceEl: HTMLElement) {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('[data-pane="favorites"]')).filter(
    (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    },
  );
  if (!candidates.length) return;

  const iconEl = sourceEl.querySelector('svg') ?? sourceEl;
  const sRect = iconEl.getBoundingClientRect();
  const sx = sRect.left + sRect.width / 2;
  const sy = sRect.top + sRect.height / 2;

  // 选取距离当前星标最近的可见「自选」标签
  let targetEl = candidates[0];
  let bestDist = Infinity;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - sx, r.top + r.height / 2 - sy);
    if (d < bestDist) {
      bestDist = d;
      targetEl = el;
    }
  }

  const tRect = targetEl.getBoundingClientRect();
  const tx = tRect.left + tRect.width / 2;
  const ty = tRect.top + tRect.height / 2;
  const dist = Math.hypot(tx - sx, ty - sy);
  if (dist < 12) return;

  const arc = Math.max(26, Math.min(72, dist * 0.26));
  const cx = (sx + tx) * 0.5 - Math.min(38, dist * 0.12);
  const cy = Math.max(8, Math.min(sy, ty) - arc);

  const flyer = document.createElement('div');
  flyer.setAttribute('aria-hidden', 'true');
  flyer.style.cssText =
    'position:fixed;left:0;top:0;width:14px;height:14px;z-index:120;pointer-events:none;will-change:transform,opacity;color:var(--ai);filter:drop-shadow(0 0 6px var(--ai));';
  flyer.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
  document.body.appendChild(flyer);

  const duration = 430;
  const start = performance.now();

  const tick = (now: number) => {
    const progress = Math.min(1, (now - start) / duration);
    // 前段轻快跃起、末段精准收敛的缓动曲线
    const t = 1 - (1 - progress) ** 2.25;
    const inv = 1 - t;
    const x = inv * inv * sx + 2 * inv * t * cx + t * t * tx;
    const y = inv * inv * sy + 2 * inv * t * cy + t * t * ty;
    const scale = 1 + Math.sin(Math.PI * t) * 0.34 - t * 0.18;
    const rot = t * 38;
    const opacity = progress > 0.88 ? (1 - progress) / 0.12 : 1;

    flyer.style.opacity = opacity.toFixed(3);
    flyer.style.transform = `translate3d(${(x - 7).toFixed(1)}px, ${(y - 7).toFixed(1)}px, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;

    if (progress < 1) {
      requestAnimationFrame(tick);
      return;
    }

    flyer.remove();
    if (targetEl.isConnected) {
      targetEl.animate?.(
        [
          { transform: 'scale(1)' },
          { transform: 'scale(1.22)', color: 'var(--ai)', offset: 0.36 },
          { transform: 'scale(0.96)', color: 'var(--ai)', offset: 0.72 },
          { transform: 'scale(1)' },
        ],
        { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
  };

  requestAnimationFrame(tick);
}

export function MarketRail({
  asset,
  select,
  trade,
  ai,
  auto,
  positions,
  extras,
  editor,
  menuStore,
  layout,
  defaultListSize,
  save,
  chart,
}: {
  extras: Record<
    | 'news'
    | 'calendar'
    | 'smartmoney'
    | 'etf'
    | 'marketData'
    | 'absorptionTape'
    | 'strategyStudio'
    | 'riskCenter'
    | 'followFeed'
    | 'sniperConsole'
    | 'orders'
    | 'history'
    | 'orderbook'
    | 'recentTrades',
    ReactNode
  >;
  editor?: Editor;
  menuStore: Editor['menuStore'];
  layout: DeskLayout;
  defaultListSize?: number;
  save: (layout: DeskLayout) => void;
  chart: ReactNode;
  asset: ChartAsset;
  select: (a: ChartAsset) => void;
  trade: ReactNode;
  ai: ReactNode;
  auto: ReactNode;
  positions: ReactNode;
}) {
  const [query, search] = useState({ market: '', favorites: '' });
  const reduced = useReducedMotion();
  const [stars, favorite] = useState(
    () => new Set((localStorage.getItem(favoriteKey) ?? '').split(',').filter(Boolean)),
  );
  const [category, choose] = useState(asset.category);
  useEffect(() => choose(asset.category), [asset.id, asset.category]);
  const [remote, update] = useState<Record<string, Quote>>(() => readSnapshot('rail-quotes') ?? {});
  const [cryptoPending, setCryptoPending] = useState(true);
  const [delayed, setDelayed] = useState(true);
  const tickers = useMarketStore((s) => s.tickers);
  const visible = useLayoutStore((s) => s.activePage === 'terminal');
  useEffect(() => {
    if (!visible || (category !== 'crypto' && asset.category !== 'crypto')) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      const prices: Record<string, Quote> = {};
      for (const a of CRYPTO_ASSETS) {
        if (controller.signal.aborted) return;
        if (restDelay() || document.hidden) break;
        if (a.id === useMarketStore.getState().activeSymbol) continue;
        try {
          const r = await fetchBinancePublicJson<Row>('/fapi/v1/ticker/24hr?symbol=' + a.id, controller.signal);
          if (controller.signal.aborted) return;
          if (r.symbol !== a.id) continue;
          prices[a.id] = {
            lastPrice: +r.lastPrice, high24h: +r.highPrice, low24h: +r.lowPrice,
            priceChangePercent: +r.priceChangePercent, volume24hUsd: +r.quoteVolume,
          };
          const quote = prices[a.id];
          update(prev => ({ ...prev, [a.id]: quote }));
        } catch { /* keep the previous quote until the next cycle */ }
      }
      if (controller.signal.aborted) return;
      const complete = Object.keys(prices).length >= CRYPTO_ASSETS.length - 1;
      setCryptoPending(false);
      setDelayed(!complete);
      if (complete) saveSnapshot('rail-quotes', prices);
      timer = window.setTimeout(refresh, restDelay() || 30000);
    }
    timer = window.setTimeout(refresh, 400);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [visible, category, asset.category]);
  const { quotes: stocks, pending: stockPending, refresh: reloadStocks } = useSnapshots('stock', visible && (category === 'stock' || asset.category === 'stock'));
  const { quotes: spots, pending: spotPending, refresh: reloadSpots } = useSnapshots('spot', visible && (category === 'spot' || asset.category === 'spot'));
  const cashQuotes = asset.category === 'spot' ? spots : stocks;
  const refresh = asset.category === 'spot' ? reloadSpots : reloadStocks;
  const snapshot = cashQuotes[asset.id];
  function quote(a: ChartAsset): Quote | undefined {
    if (a.category === 'stock') return stocks[a.id];
    if (a.category === 'spot') return spots[a.id];
    const core = a.coreSymbol && tickers[a.coreSymbol];
    const snapshot = remote[a.id];
    if (!core || !Number.isFinite(core.lastPrice)) return snapshot;
    return snapshot && a.coreSymbol !== useMarketStore.getState().activeSymbol
      ? { ...snapshot, lastPrice: core.lastPrice }
      : core;
  }
  function list(onlyStars: boolean) {
    const pending = category === 'crypto' ? cryptoPending : category === 'spot' ? spotPending : stockPending;
    const rows = markets[category].filter(
      (a) =>
        (!onlyStars || stars.has(a.id)) &&
        (a.id + a.label + a.nameZh)
          .toLowerCase()
          .includes(query[onlyStars ? 'favorites' : 'market'].trim().toLowerCase()),
    );
    return (
      <section className="market-rail @container flex h-full min-h-0 flex-col text-xs @[380px]/rail:text-[13px]">
        <div className="flex shrink-0 items-center gap-4 px-3 pb-1 text-xs">
          {(Object.keys(categories) as Array<ChartAsset['category']>).map((id) => (
            <button
              key={id}
              onClick={() => choose(id)}
              aria-pressed={category === id}
              className="py-1 font-medium text-muted-foreground hover:text-foreground aria-pressed:text-ai"
            >
              {categories[id]}
            </button>
          ))}
          <span className="ml-auto text-[10px] text-muted-foreground">
            {category === 'stock' ? 'USD · 可能延迟' : category === 'crypto' && delayed ? 'USDT · 更新中' : 'USDT'}
          </span>
        </div>
        <div
          key={category}
          className="min-h-0 flex-1 overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div className="sticky top-0 grid grid-cols-[minmax(94px,1fr)_minmax(69px,26%)_21%_19%] pr-[40px] z-10 border-b border-border/60 bg-card pl-2.5 py-1.5 text-right text-[11px] @[380px]/rail:text-xs text-muted-foreground">
            <span className="text-left">{category === 'stock' ? '股票' : '交易对'}</span>
            <span>最新价</span>
            <span>{category === 'stock' ? '日涨跌' : '24h 涨跌'}</span>
            <span>{category === 'stock' ? '成交量' : '成交额'}</span>
          </div>
          <AnimatePresence initial={false}>
          {rows.map((a) => {
            const value = quote(a);
            const pct =
              value &&
              Number.isFinite(value.priceChangePercent) &&
              (category !== 'crypto' || value.volume24hUsd)
                ? value.priceChangePercent
                : undefined;
            const name = a.label.split('/')[0];
            return (
              <motion.div
                key={a.id}
                className="overflow-hidden"
                exit={onlyStars && !reduced ? {height:0} : undefined}
                transition={{duration:0.22,ease:[0.4,0,0.2,1]}}>
              <motion.div
                exit={onlyStars && !reduced ? {y:-36} : undefined}
                transition={{duration:0.22,ease:[0.4,0,0.2,1]}}
                className="flex h-9 items-center pl-2.5 pr-3 transition-colors duration-100 hover:bg-muted"
              >
                <button
                  aria-label={a.label}
                  aria-pressed={asset.id === a.id}
                  onClick={() => select(a)}
                  className="grid h-full min-w-0 flex-1 cursor-pointer grid-cols-[minmax(94px,1fr)_minmax(69px,26%)_21%_19%] items-center text-right whitespace-nowrap font-tabular"
                >
                  <span className="flex items-center gap-2 text-left font-semibold">
                    <CoinIcon asset={a} className="size-3.5 @[380px]/rail:size-4" />
                    <span>
                      {name}
                      <span className="text-[10px] font-normal text-muted-foreground @[380px]/rail:text-[11px]">
                        {category === 'stock' ? '' : '/USDT'}
                      </span>
                    </span>
                  </span>
                  {pending && !Number.isFinite(value?.lastPrice) ? (
                    <span className="col-span-3 grid grid-cols-3 gap-4 pl-3 motion-safe:animate-pulse" data-skeleton="quote">
                      <SkeletonLine /><SkeletonLine /><SkeletonLine />
                    </span>
                  ) : (
                    <>
                      <span className="font-medium">{quotePrice(a.id, value?.lastPrice)}</span>
                      <span
                        className={cn(
                          pct && pct > 0 ? 'text-buy' : pct && pct < 0 ? 'text-sell' : 'text-muted-foreground',
                        )}
                      >
                        {pct === undefined ? '—' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%'}
                      </span>
                      <span className="text-muted-foreground">
                        <span className="text-[11px] @[380px]/rail:hidden">
                          {value?.volume24hUsd ? shortVolume.format(value.volume24hUsd) : '—'}
                        </span>
                        <span className="hidden @[380px]/rail:inline">
                          {value?.volume24hUsd ? volume.format(value.volume24hUsd) : '—'}
                        </span>
                      </span>
                    </>
                  )}
                </button>
                <button
                  aria-label={`收藏 ${name}`}
                  aria-pressed={stars.has(a.id)}
                  className="h-full flex w-7 shrink-0 cursor-pointer items-center justify-end text-muted-foreground/60 hover:text-ai aria-pressed:text-ai"
                  onClick={(e) => {
                    const adding = !stars.has(a.id);
                    const next = new Set(stars);
                    if (!adding) next.delete(a.id);
                    else next.add(a.id);
                    favorite(next);
                    localStorage.setItem(favoriteKey, [...next].join(','));
                    if (adding && !reduced) {
                      const btn = e.currentTarget;
                      btn.querySelector('svg')?.animate?.(
                        [
                          { transform: 'scale(0.8)' },
                          { transform: 'scale(1.32)', offset: 0.5 },
                          { transform: 'scale(1)' },
                        ],
                        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
                      );
                      if (!onlyStars) flyStarToFavorites(btn);
                    }
                  }}
                >
                  <Star size={12} className={stars.has(a.id) ? 'fill-current' : undefined} />
                </button>
              </motion.div>
              </motion.div>
            );
          })}
          </AnimatePresence>
          {!rows.length && (
            <p className="p-5 text-center text-muted-foreground">
              {onlyStars && !stars.size ? '点击市场中的星标添加自选' : '没有匹配的币种'}
            </p>
          )}
        </div>
      </section>
    );
  }
  const q = quote(asset);
  const coin = asset.id.replace('USDT', '');
  const [expanded, expand] = useState(false);
  const focusDetail = useStore(menuStore, (open) => expanded && !open);
  const unsupported = (
    <p className="p-5 text-muted-foreground">
      {asset.category === 'spot'
        ? '此模块不支持现货，请在交易中使用模拟市价买卖。'
        : asset.category === 'stock'
          ? '此模块不支持股票，请在交易中使用模拟市价买卖。'
          : '当前标的仅支持看图。请选择 BTC、ETH 或 SOL 进行模拟交易。'}
    </p>
  );
  return (
    <DeskPanels
      layout={layout}
      defaultListSize={defaultListSize}
      save={(next) => {
        expand(false);
        save(next);
      }}
      editor={editor}
      focus={focusDetail ? 'detail' : undefined}
      marketTools={(id) => (
        <label className="ml-auto flex h-7 min-w-16 max-w-44 flex-1 items-center gap-1.5 rounded-md border border-input/80 bg-background/85 px-2 text-xs text-muted-foreground transition-colors hover:border-ring/70 focus-within:border-ai focus-within:ring-1 focus-within:ring-ai/35">
          <Search size={13} className="shrink-0 text-muted-foreground" />
          <input
            type="search"
            aria-label="搜索币种"
            placeholder={category === 'stock' ? '搜索股票' : '搜索币种'}
            className="min-w-0 w-full bg-transparent text-foreground placeholder:text-muted-foreground/70 outline-none"
            value={query[id]}
            onChange={(e) => search({ ...query, [id]: e.target.value })}
          />
        </label>
      )}
      panels={{
        ...extras,
        chart,
        ...(asset.category === 'crypto'
          ? { positions, trade: trade ?? unsupported }
          : {
              orderbook: unsupported,
              recentTrades: unsupported,
              orders: <p className="p-5 text-muted-foreground">模拟市价单直接成交，没有待成交委托。</p>,
              history: <CashTradingPanel asset={asset} quotes={cashQuotes} view="history" refresh={refresh} />,
              positions: <CashTradingPanel asset={asset} quotes={cashQuotes} view="holdings" refresh={refresh} />,
              trade: <CashTradingPanel key={asset.id} asset={asset} quotes={cashQuotes} view="trade" refresh={refresh} />,
            }),
        ai: ai ?? unsupported,
        auto: auto ?? unsupported,
        detail:
          asset.category !== 'crypto' ? (
            !snapshot && (asset.category === 'spot' ? spotPending : stockPending)
              ? <PanelSkeleton shape="metrics" label="正在加载行情详情" />
              : <div className="min-h-0 flex-1 overflow-y-auto">
                  <MarketSummary asset={asset} q={snapshot} refresh={refresh} />
                  {asset.category === 'spot' && visible && <div className="border-t border-border px-4 py-3 text-[13px]">
                    <AssetNews key={asset.id} coin={coin.replace(/^SPOT:/, '')} name={asset.nameZh}
                      domain={assetSources[coin.replace(/^SPOT:/, '')]?.[1]} />
                  </div>}
                </div>
          ) : (
            <AssetDetail
              key={asset.id}
              asset={asset}
              quote={q}
              profile={profiles[coin]}
              visible={visible}
              expanded={expanded}
              toggle={() => expand(!expanded)}
            />
          ),
        market: list(false),
        favorites: list(true),
      }}
    />
  );
}
