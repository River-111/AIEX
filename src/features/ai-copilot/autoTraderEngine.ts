import { analysisAllowed } from '@/shared/paper-engine/accountRisk';
import { goalStatus } from './tradingGoal';
import { useEffect } from 'react';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import {
  analyzeWithDeepSeek,
  type DeepSeekDecision,
  isDeepSeekReady,
} from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import { headlineKey, useNewsStore } from '@/shared/news-feed/newsStore';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { getDecisionSnapshot, isDecisionSnapshotFresh } from '@/shared/binance/decisionSnapshot';
import { decisionFor, executeSignal, recordDecision } from './autoExecution';
import { modelMarket } from './signalSnapshot';
import { useAutoTraderStore } from './autoTraderStore';
import { scanTechnicalSignals } from './techScanner';
import { runPositionReviews } from './positionManager';

/** 自动交易扫描间隔 */
export const AUTO_TRADER_TICK_MS = 4000;
const TECH_SCAN_INTERVAL_MS = 3 * 60_000;
let lastTechScanAt = 0;

function newsKey(item: NewsItem): string {
  return item.id.startsWith('sig-') ? item.title.trim().toLowerCase() : headlineKey(item.title);
}

function shortTitle(item: NewsItem): string {
  const t = item.titleZh ?? item.title;
  return t.length > 28 ? `${t.slice(0, 28)}…` : t;
}

export function getTodayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 今日 AI 自动/手动执行的 AI 单已实现盈亏合计 */
export function getTodayAiRealizedPnl(): number {
  const start = getTodayStart();
  return usePaperStore
    .getState()
    .tradeHistory.filter(
      (r) => r.source === 'AI_AGENT' && r.timestamp >= start && r.realizedPnl !== undefined
    )
    .reduce((acc, r) => acc + (r.realizedPnl ?? 0), 0);
}

// Re-read the ledger for every signal, including delayed model responses.
function enforceGoal() {
  const state = useAutoTraderStore.getState();
  if (!state.running || !state.goalMode) return;
  const book = usePaperStore.getState();
  const status = goalStatus(state.goal, state.config, book);
  if (!state.startedAt || state.startedAt < status.start || state.startedAt >= status.end) {
    state.stop('目标交易已到期，新一天需重新启动');
  } else if (status.reason) {
    state.stop(status.reason + '，已停止自动交易');
  } else if (status.reserved > status.cap + Math.min(0, status.net)) {
    const pending = book.openOrders.filter(order => order.goalExpiresAt !== undefined);
    for (const order of pending) book.cancelOrder(order.id);
    if (pending.length) state.addLog({ level: 'RISK', message: '风险额度不足，已撤销目标挂单' });
  }
  return status;
}

// 旧版本把整个标题存为已处理。新记录细分到币种，便于其他币种在报价就绪后补研判。
function newsSymbolKey(item: NewsItem, symbol: SymbolCode) {
  return `news:${symbol}:${newsKey(item)}`;
}

type SignalSource = 'news' | 'technical';

function signalEnabled(source: SignalSource) {
  const state = useAutoTraderStore.getState();
  return state.running && analysisAllowed() && (source === 'technical' ? (state.config.enableTechScanner ?? true) : state.config.enableMacroHunter);
}

// Avoid duplicate submissions across consecutive 4s ticks. Do not consume a
// headline simply because a contract's book has not arrived yet.
const inFlight = new Set<string>();
const retryAfter = new Map<SymbolCode, number>();

function dispatchToEvaluator(
  item: NewsItem,
  symbol: SymbolCode,
  source: SignalSource,
  key: string,
  summary: string
): void {
  const at = useAutoTraderStore.getState();
  const requestKey = `${at.startedAt}:${key}`;
  if (!signalEnabled(source) || at.processedKeys[key] || inFlight.has(requestKey)
      || (retryAfter.get(symbol) ?? 0) > Date.now()) return;

  const stillRunning = () => signalEnabled(source) && useAutoTraderStore.getState().startedAt === at.startedAt;
  const unavailable = () => {
    if ((retryAfter.get(symbol) ?? 0) > Date.now()) return;
    retryAfter.set(symbol, Date.now() + 30_000);
    recordDecision(decisionFor(symbol, false), '缺少新鲜的报价、分钟线或盘口，跳过本次研判');
  };
  async function evaluate() {
    let snapshot = await getDecisionSnapshot(symbol);
    if (!stillRunning() || useAutoTraderStore.getState().config !== at.config) return;
    if (!snapshot || snapshot.symbol !== symbol) return unavailable();
    const market = modelMarket(snapshot);
    if (!market || !isDecisionSnapshotFresh(snapshot)) return unavailable();
    retryAfter.delete(symbol);
    if (Date.now() - item.publishedAt > at.config.newsMaxAgeMin * 60_000) return;
    const withModel = isDeepSeekReady();
    at.markProcessed(key);
    at.addLog({ level: 'INFO', symbol, message: `${summary} · ${withModel ? '送交 DeepSeek 研判' : '本地策略研判'}` });
    const symbolPositions = usePaperStore.getState().positions.filter(p => p.symbol === symbol);
    let decision: DeepSeekDecision | null = null;
    if (withModel) {
      const model = { ...decisionFor(symbol, true), market: '模型研判', trigger: item.titleZh ?? item.title };
      decision = await analyzeWithDeepSeek({
        ...market, activeNews: item, symbolPositions,
        smartMoney: at.config.enableSmartMoney ? useSmartMoneyStore.getState().consensus[symbol] ?? null : null,
      });
      if (!stillRunning()) return;
      if (useAutoTraderStore.getState().config !== at.config) return recordDecision(model, '交易参数已变更，旧研判作废');
      if (!decision) return recordDecision(model, 'DeepSeek 研判失败，本条跳过');
      if (decision.action === 'HOLD') {
        return recordDecision({ ...model, confidence: decision.confidence, rawAtrPct: market.rawAtrPct,
          atrPct: market.atrSwingPct }, decision.headline);
      }
      // Reacquire the requested contract, even if the user switched charts.
      const current = await getDecisionSnapshot(symbol);
      if (!stillRunning()) return;
      if (!current || current.symbol !== symbol || current.feedVersion !== snapshot.feedVersion
          || Date.now() - snapshot.fetchedAt > 60_000 || Date.now() - decision.createdAt > 60_000) {
        return recordDecision(model, '行情或研判已过期，不执行旧信号');
      }
      if (useAutoTraderStore.getState().config !== at.config) return recordDecision(model, '交易参数已变更，旧研判作废');
      snapshot = current;
    }
    enforceGoal();
    if (!stillRunning() || Date.now() - item.publishedAt > at.config.newsMaxAgeMin * 60_000) return;
    executeSignal(item, snapshot, !!getActiveMacroWindow(), decision,
      symbolPositions.length === 1 ? symbolPositions[0].id : undefined);
  }

  inFlight.add(requestKey);
  void evaluate().catch(() => {
    if (stillRunning()) recordDecision(decisionFor(symbol, false), '信号处理异常，本次研判已终止', 'RISK');
  }).finally(() => inFlight.delete(requestKey));
}


/** 自动交易单次扫描：风控检查 → 清理过期挂单 → 处理新快讯与聪明钱共识 */
export function runAutoTraderTick(): void {
  enforceGoal();
  const at = useAutoTraderStore.getState();
  if (!at.running) return;
  at.touchTick();

  const cfg = at.config;
  const now = Date.now();

  // 0. 日内止损熔断
  const todayPnl = getTodayAiRealizedPnl();
  if (todayPnl <= -Math.abs(cfg.dailyLossLimit)) {
    at.stop(
      `今日 AI 已实现亏损 ${todayPnl.toFixed(2)} USDT，触及日内止损上限 ${cfg.dailyLossLimit} USDT，自动停止`
    );
    return;
  }

  if (cfg.managePositions) runPositionReviews();

  // 1. 撤销超时未成交的 AI 限价单（对应方案的「逻辑失效条件」）
  const paper = usePaperStore.getState();
  paper.openOrders
    .filter((o) => o.source === 'AI_AGENT' && (!at.goalMode || o.goalExpiresAt !== undefined) && now - o.createdAt > cfg.limitOrderTtlMin * 60_000)
    .forEach((o) => {
      usePaperStore.getState().cancelOrder(o.id);
      at.addLog({
        level: 'INFO',
        symbol: o.symbol,
        message: `AI 限价单 @ ${o.price} 超过 ${cfg.limitOrderTtlMin} 分钟未成交，已自动撤销`,
      });
    });

  // 2. 🦅 宏观猎手：筛选新出现的高冲击、仍在时效内的快讯
  if (cfg.enableMacroHunter) {
    const maxAgeMs = cfg.newsMaxAgeMin * 60_000;
    const candidates = useNewsStore
      .getState()
      .items.filter(n => !n.id.startsWith('cal-focus-') && !n.id.startsWith('sig-') && !at.processedKeys[newsKey(n)]
        && !at.processedKeys[n.title.trim().toLowerCase()])
      .filter((n) => now - n.publishedAt <= maxAgeMs)
      .sort((a, b) => b.impactScore - a.impactScore);

    for (const item of candidates) {
      if (item.impactScore < cfg.minImpact) continue;

      if (item.sentiment === 'NEUTRAL' && !isDeepSeekReady()) {
        const key = `neutral:${newsKey(item)}`;
        if (!useAutoTraderStore.getState().processedKeys[key]) {
          at.markProcessed(key);
          at.addLog({
            level: 'INFO',
            message: `高冲击快讯方向不明（${item.impactScore}）「${shortTitle(item)}」，等待盘面脉冲确认方向`,
          });
        }
        continue;
      }

      for (const symbol of item.symbols) {
        // 兼容升级前按原始标题保存的逐币种记录。
        if (at.processedKeys[`news:${symbol}:${item.title.trim().toLowerCase()}`]) continue;
        dispatchToEvaluator(item, symbol, 'news', newsSymbolKey(item, symbol),
          `🦅 捕获快讯 · 冲击 ${item.impactScore} · ${item.source}「${shortTitle(item)}」`);
      }
    }
  }

  // 3. 📈 K 线指标自主巡航：每 3 分钟扫描 当前合约及 BTC/ETH/SOL 15m 真实 K 线与多指标，发现结构即送交 DeepSeek 拍板
  if ((cfg.enableTechScanner ?? true) && now - lastTechScanAt >= TECH_SCAN_INTERVAL_MS) {
    lastTechScanAt = now;
    void scanTechnicalSignals().then((signals) => {
      const curAt = useAutoTraderStore.getState();
      if (!signalEnabled('technical') || curAt.startedAt !== at.startedAt) return;

      if (signals.length === 0) {
        curAt.addLog({
          level: 'INFO',
          message: '📈 15m K 线巡航完毕：当前合约及 BTC/ETH/SOL 暂无符合条件的指标组合，继续等待',
        });
        return;
      }

      for (const sig of signals) {
        dispatchToEvaluator(sig.signalItem, sig.symbol, 'technical', sig.dedupKey, `📈 捕获 ${sig.summaryText}`);
      }
    });
  }
  // 注：Hyperliquid 聪明钱不再独立开单，改为在 executeSignal 中作为「一票否决 / 同向共振加分」网关
}

/** 重大数据窗口：高重要性日程公布前 5 分钟 至 公布后 20 分钟 */
const MACRO_WINDOW_BEFORE_MS = 5 * 60_000;
const MACRO_WINDOW_AFTER_MS = 20 * 60_000;

/** 窗口内：15 秒涨跌 ≥ 0.3% 即视为数据驱动脉冲；窗口外：60 秒 ≥ 0.8% 才触发 */
const PULSE_RULES = {
  macro: { lookbackMs: 15_000, threshold: 0.003 },
  normal: { lookbackMs: 60_000, threshold: 0.008 },
};
const PULSE_COOLDOWN_MS = 60_000;

/** 当前处于公布窗口内的高重要性经济日程（如 CPI / 非农 / 利率决议） */
export function getActiveMacroWindow(now = Date.now()) {
  return (
    useNewsStore
      .getState()
      .calendarEvents.filter(
        (ev) =>
          ev.impact === 'High' &&
          now >= ev.timestamp - MACRO_WINDOW_BEFORE_MS &&
          now <= ev.timestamp + MACRO_WINDOW_AFTER_MS
      )
      .sort((a, b) => Math.abs(now - a.timestamp) - Math.abs(now - b.timestamp))[0] ?? null
  );
}

/**
 * 监听币安实时成交价，识别短时价格脉冲。
 * 免费新闻源有几分钟延迟，而 CPI 等数据的行情在前几秒就已走完，所以直接以盘面为准。
 * 由 WebSocket 推送驱动（而非定时器），页面在后台时也不会被浏览器降频。
 */
function startPulseWatcher(): () => void {
  const buffer: Array<{ t: number; p: number }> = [];
  let symbol = useMarketStore.getState().activeSymbol;
  let lastPulseAt = 0;

  return useMarketStore.subscribe((state) => {
    const atState = useAutoTraderStore.getState();
    if (!atState.running || !atState.config.enableMacroHunter) return;

    if (state.activeSymbol !== symbol) {
      symbol = state.activeSymbol;
      buffer.length = 0;
    }

    const price = state.tickers[symbol]?.lastPrice;
    if (!Number.isFinite(price) || price <= 0) return;

    const now = Date.now();
    const last = buffer[buffer.length - 1];
    if (last && last.p === price && now - last.t < 1000) return;
    buffer.push({ t: now, p: price });
    while (buffer.length > 0 && now - buffer[0].t > 90_000) buffer.shift();

    if (now - lastPulseAt < PULSE_COOLDOWN_MS) return;

    const macroEvent = getActiveMacroWindow(now);
    const rule = macroEvent ? PULSE_RULES.macro : PULSE_RULES.normal;
    const ref = buffer.find((x) => now - x.t <= rule.lookbackMs);
    // 缓冲区覆盖时长不足时不判断，避免刚启动就误触发
    if (!ref || now - buffer[0].t < rule.lookbackMs * 0.6) return;

    const change = (price - ref.p) / ref.p;
    if (Math.abs(change) < rule.threshold) return;
    lastPulseAt = now;

    const up = change > 0;
    const pct = `${up ? '+' : ''}${(change * 100).toFixed(2)}%`;
    const seconds = Math.round((now - ref.t) / 1000);
    const eventLabel = macroEvent
      ? `${macroEvent.countryLabel}「${macroEvent.titleZh ?? macroEvent.title}」公布窗口`
      : '非数据窗口';

    const item = useNewsStore.getState().injectSignalEvent({
      title: `${eventLabel} · ${symbol} ${seconds} 秒内${up ? '急拉' : '急跌'} ${pct}`,
      sentiment: up ? 'BULLISH' : 'BEARISH',
      importance: macroEvent ? 90 : 85,
      breakdown: `${rule.lookbackMs / 1000} 秒内涨跌幅绝对值 ≥ ${rule.threshold * 100}%，${macroEvent ? '数据窗口赋 90 分' : '普通时段赋 85 分'}。币安实时成交价 ${ref.p} → ${price}（${pct} / ${seconds}s）${
        macroEvent ? ` · 重大数据窗口：${macroEvent.title}` : ''
      }`,
      symbols: [symbol],
    });

    dispatchToEvaluator(item, symbol, 'news', newsSymbolKey(item, symbol),
      `⚡ 盘面脉冲：${seconds} 秒${up ? '上涨' : '下跌'} ${pct}（${eventLabel}）`);
  });
}

/** 在面板挂载期间驱动自动交易：定时扫描快讯 + 实时监听盘面脉冲 */
export function useAutoTraderRunner(): void {
  const manageCalendar = useAutoTraderStore(s => s.running && s.config.dynamicManagement);
  useEffect(() => {
    if (!manageCalendar) return;
    // The K-line-only strategy also needs macro event windows.
    const refresh = () => void useNewsStore.getState().fetchRealCalendar();
    refresh();
    const timer = setInterval(refresh, 15 * 60_000);
    return () => clearInterval(timer);
  }, [manageCalendar]);
  const session = useAutoTraderStore((s) => s.running ? s.startedAt ?? 0 : null);

  useEffect(() => {
    if (session === null) return;
    retryAfter.clear();
    const off = usePaperStore.subscribe((book, prev) => {
      if (book.tradeHistory !== prev.tradeHistory && book.tradeHistory[0]?.riskWarning) {
        const row = book.tradeHistory[0];
        useAutoTraderStore.getState().addLog({ level: 'RISK', symbol: row.symbol, message: row.riskWarning! });
      }
      if (book.tradeHistory !== prev.tradeHistory || book.positions !== prev.positions
        || book.openOrders.length > prev.openOrders.length) enforceGoal();
    });
    runAutoTraderTick();
    const timer = setInterval(runAutoTraderTick, AUTO_TRADER_TICK_MS);
    const stopPulse = startPulseWatcher();
    return () => {
      clearInterval(timer);
      off();
      stopPulse();
    };
  }, [session]);
}
