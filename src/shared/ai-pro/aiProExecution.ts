import { useEffect } from 'react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { type OrderSide, usePaperStore } from '@/shared/paper-engine/paperStore';
import { useAiProStore } from './aiProStore';
import { fetchBinanceCandles } from '@/shared/binance/publicRest';
import { closedBars, crossAt, currentDayPnl, ema, intervalSeconds } from './paperSignal';

/**
 * 执行指定 AI 策略部署策略的开仓指令，真实写入交易台 paperStore 撮合引擎
 */
export function executeDeploymentSignal(
  deploymentId: string,
  forcedSide?: OrderSide,
  paperSignalAt?: number
): { ok: boolean; error?: string } {
  const aiState = useAiProStore.getState();
  if (aiState.killSwitchActive) {
    return { ok: false, error: '全局紧急熔断已激活，无法开仓' };
  }

  const dep = aiState.deployments.find((d) => d.id === deploymentId);
  if (!dep) return { ok: false, error: '未找到策略部署实例' };
  if (dep.status !== 'RUNNING') {
    return { ok: false, error: '策略未处于运行中状态，请先恢复运行' };
  }

  if (dep.mode !== 'PAPER' || !dep.paperRule || (dep.authorizedUntil ?? 0) <= Date.now()) {
    return { ok: false, error: '此实例没有有效的模拟授权，请重新审批' };
  }
  if (!forcedSide || !aiState.permissions.allowFuturesTrading || !aiState.permissions.futuresConfirmed ||
      !usePaperStore.getState().subAccounts.some((a) => a.id === dep.subAccountId && a.allowFutures) ||
      !aiState.guardrails.symbolWhitelist.includes(dep.symbol) ||
      dep.maxLeverage > aiState.guardrails.maxLeverage ||
      currentDayPnl(dep) <= -Math.min(dep.maxDailyLossUsd, aiState.guardrails.maxDailyLossUsd)) {
    return { ok: false, error: '当前实例不符合授权与风险边界' };
  }
  const ticker = useMarketStore.getState().tickers[dep.symbol];
  const price = ticker?.lastPrice;
  if (!Number.isFinite(price) || price <= 0 || (paperSignalAt && useMarketStore.getState().status !== 'binance-live')) {
    return { ok: false, error: '当前实时行情尚未就绪，请稍候重试' };
  }

  if (dep.budgetUsd > aiState.guardrails.maxSingleOrderUsd) {
    return {
      ok: false,
      error: `预算 ${dep.budgetUsd} U 超出全局单笔风控上限 ${aiState.guardrails.maxSingleOrderUsd} U`,
    };
  }

  const side = forcedSide;

  const decimals = dep.symbol === 'BTCUSDT' ? 3 : dep.symbol === 'ETHUSDT' ? 2 : 1;
  const priceDecimals = dep.symbol === 'BTCUSDT' ? 1 : dep.symbol === 'ETHUSDT' ? 2 : 3;
  const scale = 10 ** decimals;
  const size = Math.floor(dep.budgetUsd / price * scale) / scale;
  if (size <= 0) return { ok: false, error: '预算不足以达到最小模拟数量' };
  const slPct = dep.stopLossPct / 100;
  const tpPct = dep.paperRule.takeProfitPct / 100;

  const dir = side === 'LONG' ? 1 : -1;
  const stopLoss = Number((price * (1 - dir * slPct)).toFixed(priceDecimals));
  const takeProfit = Number((price * (1 + dir * tpPct)).toFixed(priceDecimals));
  const res = usePaperStore.getState().placeOrder({
    symbol: dep.symbol,
    side,
    type: 'MARKET',
    size,
    leverage: dep.marketType === 'SPOT' ? 1 : dep.maxLeverage,
    executionPrice: price,
    takeProfit,
    stopLoss,
    source: 'AI_AGENT',
    deploymentId: dep.id,
    subAccountId: dep.subAccountId,
    strategyName: dep.strategyName,
    aiReason: `[AI 策略 · ${dep.liveRehearsal ? '实盘演练（模拟资金）' : '模拟盘'}] ${dep.strategyName} (${dep.strategyVersion}) · SL ${stopLoss} / TP ${takeProfit}`,
    triggerTitle: paperSignalAt ? `EMA 收盘交叉 · ${new Date(paperSignalAt).toLocaleString()}` : '人工触发 · 并非策略信号',
  });

  if (res.ok) {
    aiState.recordDeploymentTradeOpen(
      dep.id,
      `AI 策略开仓成交：${dep.strategyName} ${side === 'LONG' ? '做多' : '做空'} ${size} ${dep.symbol} @ ${price}`
    );
  }

  return res;
}

/**
 * 一键平掉指定 AI 策略部署策略在交易台中的全部持仓与挂单
 */
export function closeDeploymentPositions(deploymentId: string, reason?: string): number {
  const paper = usePaperStore.getState();
  const tickers = useMarketStore.getState().tickers;
  const dep = useAiProStore.getState().deployments.find((d) => d.id === deploymentId);

  paper.openOrders
    .filter((o) => o.deploymentId === deploymentId)
    .forEach((o) => paper.cancelOrder(o.id));

  const matchedPositions = paper.positions.filter((p) => p.deploymentId === deploymentId);
  matchedPositions.forEach((pos) => {
    paper.requestClose(
      pos.id,
      tickers[pos.symbol]?.lastPrice,
      reason ?? `AI 策略手动平仓 · ${dep?.strategyName ?? deploymentId}`
    );
  });

  return matchedPositions.length;
}

/** 常驻巡检已授权的模拟策略。资金与平仓流水由共享账户处理。 */
export function useAiProRunner() {
  useEffect(() => {
    let busy = false;
    const controller = new AbortController();
    async function tick() {
      if (busy || controller.signal.aborted) return;
      busy = true;
      try {
        const ai = useAiProStore.getState();
        if (ai.killSwitchActive) return;
        const running = ai.deployments.filter((d) => d.mode === 'PAPER' && d.status === 'RUNNING' && d.paperRule);
        await Promise.all(running.map(async (dep) => {
          const rule = dep.paperRule!;
          if ((dep.authorizedUntil ?? 0) <= Date.now()) { ai.pauseDeployment(dep.id); return; }
          if (currentDayPnl(dep) <= -Math.min(dep.maxDailyLossUsd, ai.guardrails.maxDailyLossUsd)) { ai.pauseDeployment(dep.id); return; }
          try {
            const bars = closedBars(await fetchBinanceCandles(dep.symbol, rule.interval, 300, controller.signal), rule.interval, Date.now());
            const last = bars.at(-1);
            if (!last || bars.length <= rule.slow || controller.signal.aborted || useMarketStore.getState().status !== 'binance-live') return;
            const closeAt = (last.time + intervalSeconds[rule.interval]) * 1000;
            if (Date.now() - closeAt > 90_000 || !ai.claimPaperBar(dep.id, closeAt)) return;
            const closes = bars.map((bar) => bar.close);
            const side = crossAt(ema(closes, rule.fast), ema(closes, rule.slow), closes.length - 1);
            if (!side) return;
            const paper = usePaperStore.getState();
            const positions = paper.positions.filter((p) => p.deploymentId === dep.id);
            if (positions.length) {
              const quote = useMarketStore.getState().tickers[dep.symbol]?.lastPrice ?? 0;
              if (quote > 0 && positions.some((p) => p.side !== side)) closeDeploymentPositions(dep.id, '反向 EMA 收盘交叉 · 模拟平仓');
              return;
            }
            if (!paper.openOrders.some((o) => o.deploymentId === dep.id)) executeDeploymentSignal(dep.id, side, closeAt);
          } catch {
            // 断网或数据缺失时不产生替代交易信号。
          }
        }));
      } finally { busy = false; }
    }
    const timer = window.setInterval(() => void tick(), 15_000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);
}
