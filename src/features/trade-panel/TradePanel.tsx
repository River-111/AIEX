import { useEffect, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatUsd } from '@/shared/lib/cn';
import { springGentle, springSnappy } from '@/shared/motion/presets';
import { type OrderType, usePaperStore } from '@/shared/paper-engine/paperStore';

const LEVERAGE_PRESETS = [5, 10, 20, 50, 100];
const SIZE_PCTS = [0.25, 0.5, 0.75, 1];
const EXPANDED_STORAGE_KEY = 'ai-futures-trade-panel-expanded';

export function TradePanel() {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const ticker = useMarketStore((s) => s.tickers[s.activeSymbol]);
  const asks = useMarketStore((s) => s.asks);
  const bids = useMarketStore((s) => s.bids);

  const availableBalance = usePaperStore((s) => s.availableBalance);
  const placeOrder = usePaperStore((s) => s.placeOrder);

  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [leverage, setLeverage] = useState<number>(10);
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [sizeInput, setSizeInput] = useState<string>('0.1');
  const [showTpSl, setShowTpSl] = useState<boolean>(false);
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  // 默认收起，避免右侧列过高挡住底部持仓；展开状态记忆到 localStorage
  const [expanded, setExpanded] = useState<boolean>(
    () => typeof window !== 'undefined' && localStorage.getItem(EXPANDED_STORAGE_KEY) === '1'
  );

  const toggleExpanded = () => {
    setExpanded((v) => {
      localStorage.setItem(EXPANDED_STORAGE_KEY, v ? '0' : '1');
      return !v;
    });
  };

  // 切换交易对时同步默认委托价与默认数量
  useEffect(() => {
    setLimitPrice(Number.isFinite(ticker.lastPrice) ? String(ticker.lastPrice) : '');
    setSizeInput(activeSymbol === 'BTCUSDT' ? '0.1' : activeSymbol === 'ETHUSDT' ? '1.5' : '20');
    setTakeProfit('');
    setStopLoss('');
    setErrorMsg('');
  }, [activeSymbol]);

  const refPrice = orderType === 'MARKET' ? ticker.lastPrice : parseFloat(limitPrice) || ticker.lastPrice;
  const parsedSize = parseFloat(sizeInput) || 0;
  const estimatedMargin = refPrice > 0 && parsedSize > 0 ? (refPrice * parsedSize) / leverage : 0;

  const handleQuickPct = (pct: number) => {
    if (refPrice <= 0) return;
    // 预留 1% 缓冲防止价格轻微波动导致保证金不足
    const maxNotional = availableBalance * leverage * pct * 0.99;
    const calcSize = maxNotional / refPrice;
    const decimals = activeSymbol === 'BTCUSDT' ? 3 : activeSymbol === 'ETHUSDT' ? 2 : 1;
    setSizeInput(calcSize.toFixed(decimals));
  };

  const handleSubmit = (side: 'LONG' | 'SHORT') => {
    setErrorMsg('');
    const bestMarketPrice =
      side === 'LONG'
        ? (asks[0]?.price ?? ticker.lastPrice)
        : (bids[0]?.price ?? ticker.lastPrice);

    const execPrice = orderType === 'MARKET' ? bestMarketPrice : parseFloat(limitPrice);
    const tp = takeProfit ? parseFloat(takeProfit) : undefined;
    const sl = stopLoss ? parseFloat(stopLoss) : undefined;

    const res = placeOrder({
      symbol: activeSymbol,
      side,
      type: orderType,
      size: parsedSize,
      leverage,
      executionPrice: execPrice,
      takeProfit: tp,
      stopLoss: sl,
      source: 'MANUAL',
    });

    if (!res.ok && res.error) {
      setErrorMsg(res.error);
    }
  };

  return (
    <section className="flex shrink-0 flex-col rounded-xl border border-border bg-card p-3.5">
      {/* 头部：可折叠标题 + 市价/限价胶囊切换 */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          className="flex items-center gap-1.5 text-xs font-semibold text-foreground cursor-pointer"
        >
          <motion.span
            animate={{ rotate: expanded ? 0 : -90 }}
            transition={springSnappy}
            className="flex text-muted-foreground"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </motion.span>
          手动合约下单
        </button>
        {!expanded && (
          <span className="text-[11px] text-muted-foreground font-tabular">
            可用 {formatUsd(availableBalance)} USDT
          </span>
        )}
        {expanded && (
        <div className="flex rounded-lg bg-muted p-0.5 ring-1 ring-border">
          {(['MARKET', 'LIMIT'] as const).map((t) => {
            const active = orderType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setOrderType(t);
                  if (t === 'LIMIT' && !limitPrice) setLimitPrice(String(ticker.lastPrice));
                }}
                className={cn(
                  'relative rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="order-type-pill"
                    transition={springSnappy}
                    className="absolute inset-0 rounded-md bg-secondary"
                  />
                )}
                <span className="relative z-10">{t === 'MARKET' ? '市价委托' : '限价委托'}</span>
              </button>
            );
          })}
        </div>
        )}
      </div>

      <AnimatePresence initial={false}>
      {expanded && (
      <motion.div
        key="trade-body"
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }}
        transition={springGentle}
        className="overflow-hidden"
      >
      <div className="pt-3">
      {/* 杠杆选择条 */}
      <div className="mb-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1 text-muted-foreground">
            <SlidersHorizontal className="h-3 w-3" /> 杠杆倍数
          </span>
          <span className="font-semibold text-warning font-tabular">{leverage}x 全仓</span>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {LEVERAGE_PRESETS.map((lv) => (
            <button
              key={lv}
              type="button"
              onClick={() => setLeverage(lv)}
              className={cn(
                'rounded-md py-1 text-xs font-medium ring-1 transition-all cursor-pointer font-tabular',
                leverage === lv
                  ? 'bg-warning/15 text-warning ring-warning/40'
                  : 'bg-muted/70 text-muted-foreground ring-border hover:text-foreground'
              )}
            >
              {lv}x
            </button>
          ))}
        </div>
      </div>

      {/* 限价输入框（仅限价单展开） */}
      <AnimatePresence initial={false}>
        {orderType === 'LIMIT' && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="mb-2.5">
              <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
                <span>委托价格 (USDT)</span>
                <button
                  type="button"
                  onClick={() => setLimitPrice(String(ticker.lastPrice))}
                  className="text-ai hover:text-ai cursor-pointer"
                >
                  填入最新价
                </button>
              </div>
              <input
                type="number"
                step="any"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                className="w-full rounded-lg bg-muted/90 px-3 py-1.5 text-sm text-foreground ring-1 ring-border focus:ring-ring focus:outline-none font-tabular"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 委托数量与百分比快捷条 */}
      <div className="mb-2.5">
        <div className="mb-1 flex justify-between text-[11px] text-muted-foreground font-tabular">
          <span>数量 ({activeSymbol.replace('USDT', '')})</span>
          <span>可用 {formatUsd(availableBalance)} USDT</span>
        </div>
        <input
          type="number"
          step="any"
          value={sizeInput}
          onChange={(e) => setSizeInput(e.target.value)}
          className="w-full rounded-lg bg-muted/90 px-3 py-1.5 text-sm text-foreground ring-1 ring-border focus:ring-ring focus:outline-none font-tabular"
        />
        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          {SIZE_PCTS.map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => handleQuickPct(pct)}
              className="rounded bg-muted py-1 text-[11px] text-muted-foreground ring-1 ring-border hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              {pct * 100}%
            </button>
          ))}
        </div>
      </div>

      {/* 止盈止损折叠区 */}
      <div className="mb-3">
        <button
          type="button"
          onClick={() => setShowTpSl(!showTpSl)}
          className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <ChevronDown
            className={cn('h-3.5 w-3.5 transition-transform', showTpSl && 'rotate-180')}
          />
          <span>附带止盈 / 止损 (TP/SL)</span>
        </button>

        <AnimatePresence initial={false}>
          {showTpSl && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-2 grid grid-cols-2 gap-2 font-tabular">
                <input
                  type="number"
                  step="any"
                  placeholder="止盈价 TP"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className="rounded-lg bg-muted/90 px-2.5 py-1.5 text-xs text-buy placeholder:text-muted-foreground/60 ring-1 ring-border focus:outline-none"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="止损价 SL"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="rounded-lg bg-muted/90 px-2.5 py-1.5 text-xs text-sell placeholder:text-muted-foreground/60 ring-1 ring-border focus:outline-none"
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 保证金预估 */}
      <div className="mb-3 flex items-center justify-between rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] text-muted-foreground font-tabular">
        <span>预估占用保证金</span>
        <span className="font-medium text-foreground">{formatUsd(estimatedMargin)} USDT</span>
      </div>

      {errorMsg && <p className="mb-2 text-xs text-sell">{errorMsg}</p>}

      {/* 开多 / 开空双按钮 */}
      <div className="grid grid-cols-2 gap-2.5">
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={() => handleSubmit('LONG')}
          className="rounded-lg bg-buy py-2 text-xs font-semibold text-background shadow-sm shadow-buy/20 hover:bg-buy transition-colors cursor-pointer"
        >
          买入 / 开多
          <div className="text-[10px] font-normal opacity-80 font-tabular">
            {formatPrice(asks[0]?.price ?? ticker.lastPrice, activeSymbol)}
          </div>
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={() => handleSubmit('SHORT')}
          className="rounded-lg bg-sell py-2 text-xs font-semibold text-foreground shadow-sm shadow-sell/20 hover:bg-sell transition-colors cursor-pointer"
        >
          卖出 / 开空
          <div className="text-[10px] font-normal opacity-85 font-tabular">
            {formatPrice(bids[0]?.price ?? ticker.lastPrice, activeSymbol)}
          </div>
        </motion.button>
      </div>
      </div>
      </motion.div>
      )}
      </AnimatePresence>
    </section>
  );
}
