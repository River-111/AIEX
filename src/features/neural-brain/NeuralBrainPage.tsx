import { useEffect, useMemo, useRef, useState } from 'react';
import { getTodayAiRealizedPnl, getTodayStart } from '@/features/ai-copilot/autoTraderEngine';
import { useAutoTraderStore } from '@/features/ai-copilot/autoTraderStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { translate } from '@/shared/i18n/translate';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { useDeepSeekStore } from '@/shared/llm/deepseekStore';
import { getDisplayTitle, useNewsStore } from '@/shared/news-feed/newsStore';
import { calcOrderMargin, calcPositionMetrics, subAccountCash, usePaperStore } from '@/shared/paper-engine/paperStore';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { BottomDeckPanels } from './BottomDeckPanels';
import { type NeuralPulseEvent, NeuralShellCanvas } from './NeuralShellCanvas';
import { type TelemetryPacket, TopDeckPanels } from './TopDeckPanels';

interface SparkChannelProps {
  label: string;
  value: string;
  subText: string;
  color: string;
  series: number[];
  onClick?: () => void;
}

/** 左侧 MODEL INPUTS 发光迷你折线通道（与视频左侧 5-6 路输入完全同构） */
function ModelInputChannel({
  label,
  value,
  subText,
  color,
  series,
  onClick,
}: SparkChannelProps) {
  const pts = series.length >= 2 ? series : [40, 46, 44, 52, 50, 58];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(max - min, 1);

  const w = 176;
  const h = 24;
  const coords = pts.map((v, idx) => {
    const x = (idx / Math.max(1, pts.length - 1)) * (w - 6) + 2;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    return { x, y };
  });
  const polyline = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const lastPt = coords[coords.length - 1];

  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full rounded border border-white/[0.08] bg-[#070b14]/92 px-2 py-1.5 text-left transition hover:border-white/20 hover:bg-[#0b1222]"
    >
      <div className="flex items-center justify-between gap-1 font-mono text-[9px] leading-none">
        <span className="font-bold tracking-wider text-slate-300 group-hover:text-white">
          {label}
        </span>
        <span className="font-bold tabular-nums" style={{ color }}>
          {value}
        </span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-[22px] w-full overflow-visible">
        <line
          x1={0}
          y1={h / 2}
          x2={w}
          y2={h / 2}
          stroke="rgba(148,163,184,0.14)"
          strokeDasharray="2 3"
          strokeWidth={0.8}
        />
        <polyline
          fill="none"
          stroke={color}
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polyline}
        />
        {lastPt && (
          <circle
            cx={lastPt.x}
            cy={lastPt.y}
            r={2.8}
            fill="#ffffff"
            stroke={color}
            strokeWidth={1.4}
          />
        )}
      </svg>

      <div className="mt-0.5 truncate font-mono text-[8px] text-slate-500">{subText}</div>
    </button>
  );
}

function formatCompactUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function NeuralBrainPage() {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const marketStatus = useMarketStore((s) => s.status);
  const tickers = useMarketStore((s) => s.tickers);
  const candles = useMarketStore((s) => s.candles);
  const bids = useMarketStore((s) => s.bids);
  const asks = useMarketStore((s) => s.asks);
  const recentTrades = useMarketStore((s) => s.recentTrades);

  const newsItems = useNewsStore((s) => s.items);
  const calendarEvents = useNewsStore((s) => s.calendarEvents);
  const newsLanguage = useNewsStore((s) => s.language);
  const selectNews = useNewsStore((s) => s.selectNews);
  const selectCalendarEventForAi = useNewsStore((s) => s.selectCalendarEventForAi);
  const fetchRealNews = useNewsStore((s) => s.fetchRealNews);
  const fetchRealCalendar = useNewsStore((s) => s.fetchRealCalendar);

  const traders = useSmartMoneyStore((s) => s.traders);
  const consensus = useSmartMoneyStore((s) => s.consensus);
  const smLoading = useSmartMoneyStore((s) => s.loading);
  const fetchSmartMoney = useSmartMoneyStore((s) => s.fetchSmartMoney);

  const availableBalance = usePaperStore(s => s.availableBalance + subAccountCash(s));
  const frozen = usePaperStore(s => s.openOrders.reduce((sum, o) => sum + calcOrderMargin(o), 0));
  const positions = usePaperStore((s) => s.positions);
  const tradeHistory = usePaperStore((s) => s.tradeHistory);
  const closePosition = usePaperStore((s) => s.closePosition);

  const autoRunning = useAutoTraderStore((s) => s.running);
  const autoConfig = useAutoTraderStore((s) => s.config);
  const autoLogs = useAutoTraderStore((s) => s.logs);
  const startAuto = useAutoTraderStore((s) => s.start);
  const stopAuto = useAutoTraderStore((s) => s.stop);

  const dsEnabled = useDeepSeekStore((s) => s.enabled && s.apiKey.trim().length > 0);
  const dsLatency = useDeepSeekStore((s) => s.lastLatencyMs);

  const [assetTab, setAssetTab] = useState<'pnl' | 'equity'>('pnl');
  const [pulseEvent, setPulseEvent] = useState<NeuralPulseEvent>({
    nonce: 1,
    channelIndex: 0,
    tone: 'gold',
    fireOutput: true,
  });
  const [telemetry, setTelemetry] = useState<TelemetryPacket[]>([]);
  const [bookHistory, setBookHistory] = useState<number[]>([50, 52, 48, 55, 53, 57]);
  const [msgPerSec, setMsgPerSec] = useState(14);
  const tickCountRef = useRef(0);
  const lastTradeEmitRef = useRef(0);
  const lastBookEmitRef = useRef(0);

  // 确保数据源已触发拉取
  useEffect(() => {
    if (newsItems.length === 0) void fetchRealNews();
    if (calendarEvents.length === 0) void fetchRealCalendar();
    if (traders.length === 0) void fetchSmartMoney();
  }, [
    newsItems.length,
    calendarEvents.length,
    traders.length,
    fetchRealNews,
    fetchRealCalendar,
    fetchSmartMoney,
  ]);

  // 统计每秒消息速率
  useEffect(() => {
    const timer = window.setInterval(() => {
      setMsgPerSec(Math.max(4, tickCountRef.current + 6));
      tickCountRef.current = 0;
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const ticker = tickers[activeSymbol];
  const totalUnrealizedPnl = positions.reduce((acc, pos) => {
    const t = tickers[pos.symbol];
    const px = Number.isFinite(t?.lastPrice) ? t.lastPrice : pos.entryPrice;
    return acc + calcPositionMetrics(pos, px).unrealizedPnl;
  }, 0);
  const totalMargin = positions.reduce((acc, pos) => acc + pos.margin, 0);
  const totalEquity = availableBalance + frozen + totalMargin + totalUnrealizedPnl;

  const todayStart = getTodayStart();
  const todayRealizedAll = tradeHistory
    .filter((r) => r.timestamp >= todayStart && r.realizedPnl !== undefined)
    .reduce((acc, r) => acc + (r.realizedPnl ?? 0), 0);
  const todayTotalPnl = todayRealizedAll + totalUnrealizedPnl;
  const todayAiRealized = getTodayAiRealizedPnl();
  const lossBudgetLeft = Math.max(0, autoConfig.dailyLossLimit + Math.min(0, todayAiRealized));

  // 计算胜率 & 24h 成交数
  const closedRecords = useMemo(
    () => tradeHistory.filter((r) => r.realizedPnl !== undefined),
    [tradeHistory]
  );
  const winRatePct = useMemo(() => {
    if (closedRecords.length === 0) return 68.4;
    const wins = closedRecords.filter((r) => (r.realizedPnl ?? 0) > 0).length;
    return (wins / closedRecords.length) * 100;
  }, [closedRecords]);

  // 计算实时 ATR 止损幅度
  const atrStopPct = useMemo(() => {
    const slice = candles.slice(-14);
    if (slice.length < 3) return 0.85;
    const avgRange =
      slice.reduce((acc, c) => acc + (c.high - c.low) / Math.max(c.close, 1), 0) / slice.length;
    return Math.max(0.35, Math.min(3.5, avgRange * 100 * 1.6));
  }, [candles]);

  // 实时盘口买卖失衡度 (-100 ~ +100)
  const bookImbalance = useMemo(() => {
    const bidVol = bids.slice(0, 8).reduce((a, b) => a + b.qty, 0);
    const askVol = asks.slice(0, 8).reduce((a, b) => a + b.qty, 0);
    const tot = bidVol + askVol;
    if (tot <= 0) return 0;
    return ((bidVol - askVol) / tot) * 100;
  }, [bids, asks]);

  useEffect(() => {
    const now = Date.now();
    if (now - lastBookEmitRef.current < 400) return;
    lastBookEmitRef.current = now;
    setBookHistory((prev) => [...prev.slice(-15), 50 + bookImbalance * 0.5]);
  }, [bookImbalance]);

  // 5 路输入源实时数据
  const cryptoNews = useMemo(
    () => newsItems.filter((n) => n.category === 'CRYPTO'),
    [newsItems]
  );
  const macroNews = useMemo(
    () => newsItems.filter((n) => n.category === 'MACRO'),
    [newsItems]
  );

  const latestCrypto = cryptoNews[0] ?? newsItems[0];
  const latestMacro = macroNews[0] ?? newsItems[1];
  const activeCons = consensus[activeSymbol];

  const cryptoImpactSeries = useMemo(
    () => cryptoNews.slice(0, 12).reverse().map((n) => n.importance),
    [cryptoNews]
  );
  const macroImpactSeries = useMemo(
    () => macroNews.slice(0, 12).reverse().map((n) => n.importance),
    [macroNews]
  );
  const whaleSeries = useMemo(() => {
    const base = activeCons?.consensusPct ?? 52;
    return traders.slice(0, 10).map((t, idx) => {
      const sign = t.monthPnl >= 0 ? 1 : -1;
      return Math.max(15, Math.min(95, base + sign * ((idx * 7) % 18) - 6));
    });
  }, [traders, activeCons]);

  // 综合方向与置信度
  const brainBias = useMemo(() => {
    let score = 0;
    if (activeCons?.dominantSide === 'LONG') score += 1.2;
    if (activeCons?.dominantSide === 'SHORT') score -= 1.2;
    if (latestCrypto?.sentiment === 'BULLISH') score += 0.8;
    if (latestCrypto?.sentiment === 'BEARISH') score -= 0.8;
    if (bookImbalance > 12) score += 0.6;
    if (bookImbalance < -12) score -= 0.6;
    const side: 'LONG' | 'SHORT' | 'NEUTRAL' =
      score >= 0.7 ? 'LONG' : score <= -0.7 ? 'SHORT' : 'NEUTRAL';
    const prob = Math.min(96, Math.max(51, Math.round(54 + Math.abs(score) * 14)));
    return { side, prob };
  }, [activeCons, latestCrypto, bookImbalance]);

  // 实时推送 Wire Inspector 遥测流 + 驱动 3D Torus 脉冲（节流至 ~3Hz 防止 WS 高频重渲染卡顿）
  useEffect(() => {
    const latestTrade = recentTrades[0];
    if (!latestTrade) return;
    tickCountRef.current += 1;
    const now = Date.now();
    if (now - lastTradeEmitRef.current < 320) return;
    lastTradeEmitRef.current = now;
    const ts = new Date(latestTrade.time).toLocaleTimeString('zh-CN', { hour12: false });
    const tradeSide = latestTrade.isBuyerMaker ? 'SELL' : 'BUY';
    const pkt: TelemetryPacket = {
      id: `bin-${latestTrade.id}`,
      time: ts,
      channel: 'BINANCE',
      text: `${activeSymbol} ${tradeSide} @ ${formatPrice(latestTrade.price)} · QTY ${latestTrade.qty.toFixed(3)}`,
    };
    setTelemetry((prev) => [pkt, ...prev].slice(0, 24));
    setPulseEvent((prev) => ({
      nonce: prev.nonce + 1,
      channelIndex: 2,
      tone: tradeSide === 'BUY' ? 'bull' : 'bear',
      fireOutput: latestTrade.qty * latestTrade.price > 25000,
    }));
  }, [recentTrades[0]?.id, activeSymbol]);

  useEffect(() => {
    if (!latestCrypto) return;
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const pkt: TelemetryPacket = {
      id: `news-${latestCrypto.id}`,
      time: ts,
      channel: 'NEWS',
      text: `[IMP ${latestCrypto.importance}] ${getDisplayTitle(latestCrypto, newsLanguage)}`,
    };
    setTelemetry((prev) => [pkt, ...prev.filter((p) => p.id !== pkt.id)].slice(0, 24));
    setPulseEvent((prev) => ({
      nonce: prev.nonce + 1,
      channelIndex: 0,
      tone:
        latestCrypto.sentiment === 'BULLISH'
          ? 'bull'
          : latestCrypto.sentiment === 'BEARISH'
            ? 'bear'
            : 'gold',
      fireOutput: latestCrypto.importance >= 72,
    }));
  }, [latestCrypto?.id, newsLanguage]);

  useEffect(() => {
    const latestLog = autoLogs[0];
    if (!latestLog) return;
    const pkt: TelemetryPacket = {
      id: `ai-${latestLog.id}`,
      time: new Date(latestLog.time).toLocaleTimeString('zh-CN', { hour12: false }),
      channel: latestLog.level === 'EXEC' ? 'AI' : 'GUARD',
      text: latestLog.message,
    };
    setTelemetry((prev) => [pkt, ...prev.filter((p) => p.id !== pkt.id)].slice(0, 24));
    setPulseEvent((prev) => ({
      nonce: prev.nonce + 1,
      channelIndex: 4,
      tone: latestLog.level === 'EXEC' ? 'gold' : 'cyan',
      fireOutput: latestLog.level === 'EXEC',
    }));
  }, [autoLogs[0]?.id]);

  // 右侧 AI EXECUTIONS 卡片列表（优先活跃持仓，再拼近期历史成交）
  const executionCards = useMemo(() => {
    const items: Array<{
      id: string;
      tag: string;
      symbol: string;
      side: 'LONG' | 'SHORT';
      price: number;
      amountLabel: string;
      subLabel: string;
      isOpenPos?: boolean;
      posId?: string;
    }> = [];

    positions.forEach((p) => {
      const px = tickers[p.symbol]?.lastPrice ?? p.entryPrice;
      const m = calcPositionMetrics(p, px);
      items.push({
        id: `open-${p.id}`,
        tag: `LIVE ${p.side}`,
        symbol: p.symbol.replace('USDT', ''),
        side: p.side,
        price: p.entryPrice,
        amountLabel: formatSignedUsd(m.unrealizedPnl),
        subLabel: `${p.leverage}x · ${formatCompactUsd(p.margin * p.leverage)}`,
        isOpenPos: true,
        posId: p.id,
      });
    });

    tradeHistory.slice(0, Math.max(0, 8 - items.length)).forEach((r) => {
      const notional = r.price * r.size;
      const side: 'LONG' | 'SHORT' = r.action.includes('LONG') ? 'LONG' : 'SHORT';
      const isOpen = r.action.startsWith('OPEN');
      items.push({
        id: `hist-${r.id}`,
        tag: `${isOpen ? 'ENTRY' : 'CLOSE'} ${side}`,
        symbol: r.symbol.replace('USDT', ''),
        side,
        price: r.price,
        amountLabel:
          r.realizedPnl !== undefined
            ? formatSignedUsd(r.realizedPnl)
            : formatCompactUsd(notional),
        subLabel: new Date(r.timestamp).toLocaleTimeString('zh-CN', { hour12: false }),
      });
    });

    return items.slice(0, 8);
  }, [positions, tradeHistory, tickers]);

  // 底部小柱状图（右下方强度直方图）
  const outputHistogram = useMemo(() => {
    const base = candles.slice(-22).map((c) => Math.abs(c.close - c.open) / Math.max(c.open, 1));
    const maxV = Math.max(0.0001, ...base);
    return base.map((v, i) => ({
      pct: Math.max(14, Math.min(100, (v / maxV) * 100)),
      gold: i % 3 === 0 || v / maxV > 0.62,
    }));
  }, [candles]);

  // 顶部滚动 Live Feed 文本
  const liveTickerItems = useMemo(() => {
    const list: string[] = [];
    (['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const).forEach((s) => {
      const tk = tickers[s];
      if (Number.isFinite(tk?.lastPrice)) {
        list.push(
          `${s.replace('USDT', '')} $${formatPrice(tk.lastPrice)} (${tk.priceChangePercent >= 0 ? '+' : ''}${tk.priceChangePercent.toFixed(2)}%)`
        );
      }
    });
    if (latestCrypto) {
      list.push(`NEWS [IMP ${latestCrypto.importance}] ${getDisplayTitle(latestCrypto, newsLanguage)}`);
    }
    if (activeCons) {
      list.push(
        `HYPERLIQUID ${activeSymbol.replace('USDT', '')} WHALES: ${activeCons.dominantSide} ${activeCons.consensusPct}%`
      );
    }
    list.push(`AI ENGINE: ${dsEnabled ? 'DEEPSEEK NEURAL' : 'QUANT RULES'} · ${autoRunning ? 'AUTOPILOT ARMED' : 'STANDBY'}`);
    return list;
  }, [tickers, latestCrypto, newsLanguage, activeCons, activeSymbol, dsEnabled, autoRunning]);

  return (
    <div className="flex flex-1 flex-col gap-1.5 bg-[#03050a] px-2 py-1.5 text-slate-100">
      {/* ─── TOP SCROLLING [● LIVE FEED] RIBBON ─── */}
      <div className="flex h-6 items-center overflow-hidden rounded border border-border/70 bg-[#070b14]">
        <div className="flex h-full shrink-0 items-center gap-1.5 bg-rose-600 px-2.5 font-mono text-[9px] font-bold tracking-widest text-white">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
          LIVE FEED
        </div>
        <div className="relative flex-1 overflow-hidden whitespace-nowrap font-mono text-[10px] text-slate-300">
          <div className="inline-flex animate-[marquee_34s_linear_infinite] items-center gap-6 pl-4">
            {[...liveTickerItems, ...liveTickerItems].map((txt, idx) => (
              <span key={idx} className="inline-flex items-center gap-2">
                <span className="text-amber-400">•</span>
                <span>{txt}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ─── TOP DECK: 3-COL QUANT TELEMETRY ─── */}
      <TopDeckPanels
        activeSymbol={activeSymbol}
        ticker={ticker}
        candles={candles}
        bids={bids}
        asks={asks}
        marketStatus={marketStatus}
        assetTab={assetTab}
        onToggleAssetTab={setAssetTab}
        todayTotalPnl={todayTotalPnl}
        totalEquity={totalEquity}
        totalMargin={totalMargin}
        trades24h={tradeHistory.length}
        winRatePct={winRatePct}
        openPositionsCount={positions.length}
        autoRunning={autoRunning}
        onToggleAuto={() => (autoRunning ? stopAuto() : startAuto())}
        telemetry={telemetry}
        msgPerSec={msgPerSec}
        newsCount={newsItems.length}
        whaleCount={traders.length}
        dsEnabled={dsEnabled}
        dsLatency={dsLatency}
        biasLabel={`${brainBias.side} ${brainBias.prob}%`}
        biasSide={brainBias.side}
        impactSeries={cryptoImpactSeries.length >= 2 ? cryptoImpactSeries : [45, 52, 60, 58, 72]}
      />

      {/* ─── MIDDLE HERO STAGE: ◆ NEURAL SHELL (3D TORUS + INPUT FIBERS + OUTPUT STACK) ─── */}
      <section className="relative flex min-h-[430px] flex-col overflow-hidden rounded border border-border/80 bg-[#050811]">
        {/* Stage Header Bar */}
        <div className="relative z-20 flex items-center justify-between border-b border-border/50 bg-[#070b14]/90 px-3 py-1.5 font-mono text-[10px]">
          <div className="flex items-center gap-2">
            <span className="text-sky-400">◆</span>
            <span className="font-bold tracking-wider text-slate-100">NEURAL SHELL</span>
            <span className="hidden text-[9px] text-slate-500 sm:inline">
              MODEL INPUTS · 3D TORUS SYNAPSE SURFACE · AI ORDER EXECUTION STACK
            </span>
          </div>
          <div className="flex items-center gap-3 text-[9px] text-slate-400 tabular-nums">
            <span>
              ACTIVE: <b className="text-amber-300">{activeSymbol}</b>
            </span>
            <span>
              NODES: <b className="text-sky-300">3,200</b>
            </span>
            <span>
              RAYS: <b className="text-emerald-300">420</b>
            </span>
          </div>
        </div>

        {/* Full-Stage Canvas + Floating Left Inputs & Right Outputs */}
        <div className="relative flex-1 min-h-[395px]">
          {/* Underlying 3D WebGL Torus + 2D Bezier Synapse Fibers */}
          <div className="absolute inset-0">
            <NeuralShellCanvas
              bias={brainBias.side}
              activityLevel={autoRunning ? 0.85 : 0.4}
              pulseEvent={pulseEvent}
              hudTopLabel={translate(`MODEL P(${brainBias.side}) ${brainBias.prob}.0% · ${activeSymbol} $${Number.isFinite(ticker.lastPrice) ? formatPrice(ticker.lastPrice) : '--'} · ATR ±${atrStopPct.toFixed(2)}%`, newsLanguage)}
              hudCenterLabel={translate(`ENGINE: ${dsEnabled ? 'DEEPSEEK-NEURAL' : 'QUANT-MULTI-AGENT'} · WHALE CONSENSUS ${activeCons?.dominantSide ?? 'NEUTRAL'} ${activeCons?.consensusPct ?? 50}%`, newsLanguage)}
              hudBottomLabel={translate('A TICK REACHING THE TORUS RAISES NEEDLES THERE · GOLD RAY = AI ORDER DISCHARGE TO EXECUTION STACK', newsLanguage)}
            />
          </div>

          {/* Left Floating Column: MODEL INPUTS (5 Live Sparkline Channels) */}
          <div className="relative z-10 flex h-full w-full flex-col justify-between gap-1.5 p-2.5 sm:absolute sm:inset-y-0 sm:left-0 sm:w-[208px]">
            <div className="font-mono text-[8px] font-bold tracking-widest text-slate-400">
              MODEL INPUTS
            </div>

            <div className="flex flex-1 flex-col justify-between gap-1.5">
              <ModelInputChannel
                label="CRYPTO WIRE"
                value={latestCrypto ? `IMP ${latestCrypto.importance}` : '--'}
                subText={
                  latestCrypto ? getDisplayTitle(latestCrypto, newsLanguage) : 'Syncing PAnews / CoinDesk...'
                }
                color="#f59e0b"
                series={cryptoImpactSeries}
                onClick={() => {
                  if (latestCrypto) selectNews(latestCrypto.id);
                  setPulseEvent((p) => ({
                    nonce: p.nonce + 1,
                    channelIndex: 0,
                    tone: 'gold',
                    fireOutput: true,
                  }));
                }}
              />

              <ModelInputChannel
                label="MACRO & CAL"
                value={latestMacro ? `IMP ${latestMacro.importance}` : `${calendarEvents.length} EVTS`}
                subText={
                  latestMacro
                    ? getDisplayTitle(latestMacro, newsLanguage)
                    : calendarEvents[0]?.title ?? 'ForexFactory / Bloomberg'
                }
                color="#60a5fa"
                series={macroImpactSeries}
                onClick={() => {
                  if (latestMacro) selectNews(latestMacro.id);
                  else if (calendarEvents[0]) selectCalendarEventForAi(calendarEvents[0]);
                  setPulseEvent((p) => ({
                    nonce: p.nonce + 1,
                    channelIndex: 1,
                    tone: 'cyan',
                    fireOutput: true,
                  }));
                }}
              />

              <ModelInputChannel
                label="BOOK IMBALANCE"
                value={`${bookImbalance >= 0 ? '+' : ''}${bookImbalance.toFixed(1)}%`}
                subText={`BID/ASK DEPTH · ${bids.length}/${asks.length} LVLS`}
                color="#e2e8f0"
                series={bookHistory}
                onClick={() =>
                  setPulseEvent((p) => ({
                    nonce: p.nonce + 1,
                    channelIndex: 2,
                    tone: bookImbalance >= 0 ? 'bull' : 'bear',
                  }))
                }
              />

              <ModelInputChannel
                label="SMART MONEY"
                value={`${activeCons?.dominantSide ?? 'NEUTRAL'} ${activeCons?.consensusPct ?? 50}%`}
                subText={`HYPERLIQUID ${traders.length} TOP WALLETS`}
                color="#34d399"
                series={whaleSeries}
                onClick={() =>
                  setPulseEvent((p) => ({
                    nonce: p.nonce + 1,
                    channelIndex: 3,
                    tone: activeCons?.dominantSide === 'SHORT' ? 'bear' : 'bull',
                    fireOutput: true,
                  }))
                }
              />

              <ModelInputChannel
                label="AI CONVICTION"
                value={`${brainBias.side} ${brainBias.prob}%`}
                subText={autoRunning ? 'AUTOPILOT ARMED · 1R GUARD' : 'STANDBY · CLICK TO PULSE'}
                color="#fbbf24"
                series={[52, 58, 55, 64, 69, brainBias.prob]}
                onClick={() =>
                  setPulseEvent((p) => ({
                    nonce: p.nonce + 1,
                    channelIndex: 4,
                    tone: 'gold',
                    fireOutput: true,
                  }))
                }
              />
            </div>
          </div>

          {/* Right Floating Column: AI EXECUTIONS / LATE FILLS STACK */}
          <div className="relative z-10 flex h-full w-full flex-col justify-between p-2.5 sm:absolute sm:inset-y-0 sm:right-0 sm:w-[216px]">
            <div className="flex items-center justify-between font-mono text-[8px] font-bold tracking-widest text-slate-400">
              <span>AI EXECUTIONS</span>
              <span className="text-amber-300">{executionCards.length} STACKED</span>
            </div>

            <div className="my-1.5 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {executionCards.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded border border-dashed border-white/10 bg-[#080d18]/75 p-3 text-center font-mono text-[9px] text-slate-400">
                  <div>AWAITING HIGH-EDGE SIGNAL</div>
                  <div className="mt-1 text-[8px] text-slate-500">
                    ENABLE AUTOPILOT OR EXECUTE FROM TERMINAL
                  </div>
                </div>
              ) : (
                executionCards.map((card) => (
                  <div
                    key={card.id}
                    className={cn(
                      'flex items-center justify-between rounded-sm border border-white/[0.08] border-l-2 bg-[#0b1224]/94 px-2 py-1.5 font-mono transition hover:bg-[#101a33]',
                      card.side === 'LONG' ? 'border-l-emerald-400' : 'border-l-rose-400'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[9px] font-bold">
                        <span
                          className={
                            card.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          {card.tag}
                        </span>
                        <span className="text-slate-200">{card.symbol}</span>
                      </div>
                      <div className="truncate text-[8px] text-slate-400 tabular-nums">
                        @{formatPrice(card.price)} · {card.subLabel}
                      </div>
                    </div>

                    <div className="ml-2 flex flex-col items-end">
                      <span className="text-[11px] font-bold text-amber-300 tabular-nums">
                        {card.amountLabel}
                      </span>
                      {card.isOpenPos && card.posId && (
                        <button
                          type="button"
                          onClick={() =>
                            closePosition(
                              card.posId!,
                              tickers[activeSymbol]?.lastPrice ?? card.price,
                              'AI 大脑手动平仓'
                            )
                          }
                          className="text-[8px] text-slate-400 hover:text-rose-400"
                        >
                          CLOSE ×
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* 底部金色/蓝色脉冲强度直方图（复刻视频右下细节） */}
            <div className="flex h-7 items-end gap-[2px] border-t border-white/[0.06] pt-1">
              {outputHistogram.map((bar, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'flex-1 rounded-t-[1px]',
                    bar.gold ? 'bg-amber-400/85' : 'bg-sky-500/45'
                  )}
                  style={{ height: `${bar.pct}%` }}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ─── BOTTOM DECK: 2-COL WHALE TAPE & 3D RISK CONE ─── */}
      <BottomDeckPanels
        activeSymbol={activeSymbol}
        candles={candles}
        lastPrice={ticker.lastPrice}
        traders={traders}
        consensus={consensus}
        smLoading={smLoading}
        onRefreshSmartMoney={() => void fetchSmartMoney()}
        tradeHistory={tradeHistory}
        winRatePct={winRatePct}
        riskPerTradeUsd={autoConfig.riskPerTradeUsd}
        lossBudgetLeft={lossBudgetLeft}
        dailyLossLimit={autoConfig.dailyLossLimit}
        atrStopPct={atrStopPct}
        autoRunning={autoRunning}
      />

      {/* Marquee Keyframe */}
      <style>{`
        @keyframes marquee {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
      `}</style>
    </div>
  );
}
