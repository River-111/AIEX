import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassButton, GlassTabs, GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { sizeDigits } from '@/shared/binance/contracts';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatUsd } from '@/shared/lib/cn';
import { springGentle, springSnappy } from '@/shared/motion/presets';
import { type OrderType, usePaperStore } from '@/shared/paper-engine/paperStore';

const LEVERAGE_PRESETS = [1, 3, 5, 10, 15];
const SIZE_PCTS = [0.25, 0.5, 0.75, 1];
const EXPANDED_STORAGE_KEY = 'ai-futures-trade-panel-expanded';

export function TradePanel({
  alwaysExpanded = false,
  embedded = false,
}: {
  alwaysExpanded?: boolean;
  embedded?: boolean;
}) {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const ticker = useMarketStore((s) => s.tickers[s.activeSymbol]);
  const asks = useMarketStore((s) => s.asks);
  const bids = useMarketStore((s) => s.bids);

  const { maxLeverage, maxSingleOrderUsd } = useAiProStore(s => s.guardrails);
  const subAccounts = usePaperStore(s => s.subAccounts);
  const [account, setAccount] = useState('');
  const sub = subAccounts.find(a => a.id === account);
  const parentCash = usePaperStore(s => s.availableBalance);
  const availableBalance = sub?.balanceUsd ?? parentCash;
  const placeOrder = usePaperStore((s) => s.placeOrder);

  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [requestedLeverage, setLeverage] = useState(10);
  const leverage = Math.min(requestedLeverage, maxLeverage);
  const leverages = [...LEVERAGE_PRESETS.filter(value => value < maxLeverage), maxLeverage];
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [sizeInput, setSizeInput] = useState<string>();
  const [showTpSl, setShowTpSl] = useState<boolean>(false);
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const draftSymbol = useRef<string | null>(null);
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

  const decimals = sizeDigits(activeSymbol) ?? (activeSymbol === 'BTCUSDT' ? 3 : activeSymbol === 'ETHUSDT' ? 2 : 1);
  const scale = 10 ** decimals;
  const marketPrice = Math.max(ticker.lastPrice || 0, asks[0]?.price || 0, bids[0]?.price || 0);

  // 切换交易对时同步默认委托价与默认数量
  useEffect(() => {
    if (draftSymbol.current === activeSymbol) return;
    draftSymbol.current = activeSymbol;
    setLimitPrice(Number.isFinite(ticker.lastPrice) ? String(ticker.lastPrice) : '');
    setSizeInput(undefined);
    setTakeProfit('');
    setStopLoss('');
    setErrorMsg('');
  }, [activeSymbol]);

  // 仅首笔有效行情填入默认数量，后续价格更新不覆盖手动输入或清空操作。
  useEffect(() => {
    if (sizeInput !== undefined || !(marketPrice > 0)) return;
    const preset = activeSymbol === 'BTCUSDT' ? 0.1 : activeSymbol === 'ETHUSDT' ? 1.5 : 20;
    const capped = Math.floor(maxSingleOrderUsd * 0.99 / marketPrice * scale) / scale;
    setSizeInput(String(Math.min(preset, capped) || ''));
  }, [sizeInput, marketPrice, activeSymbol, maxSingleOrderUsd, scale]);

  const refPrice = orderType === 'MARKET' ? ticker.lastPrice : parseFloat(limitPrice) || ticker.lastPrice;
  const parsedSize = parseFloat(sizeInput ?? '') || 0;
  const estimatedMargin = refPrice > 0 && parsedSize > 0 ? (refPrice * parsedSize) / leverage : 0;

  const handleQuickPct = (pct: number) => {
    if (!(refPrice > 0)) return;
    // 预留 1% 缓冲防止价格轻微波动导致保证金不足
    const maxNotional = Math.min(availableBalance * leverage, maxSingleOrderUsd) * 0.99 * pct;
    const calcSize = maxNotional / (orderType === 'MARKET' ? marketPrice : refPrice);
    setSizeInput(String(Math.floor(calcSize * scale) / scale));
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
      subAccountId: account || undefined,
    });

    if (!res.ok && res.error) {
      setErrorMsg(res.error);
    }
  };

  const isExpanded = alwaysExpanded || expanded;

  return (
    <section
      className={cn(
        'flex flex-col',
        embedded
          ? 'min-h-0 flex-1 overflow-y-auto p-3'
          : cn(
              'rounded-xl border border-border bg-card p-3.5',
              alwaysExpanded ? 'min-h-0 flex-1 overflow-y-auto' : 'shrink-0'
            )
      )}
    >
      {/* 头部：可折叠标题 + 市价/限价胶囊切换 */}
      <div className="flex items-center justify-between">
        {alwaysExpanded ? (
          <div className="text-xs font-semibold text-foreground">手动合约下单</div>
        ) : (
          <GlassButton size="sm" material="tinted"
            type="button"
            onClick={toggleExpanded}
            aria-expanded={isExpanded}
            className="flex items-center gap-1.5 text-xs font-semibold text-foreground cursor-pointer"
          >
            <motion.span
              animate={{ rotate: isExpanded ? 0 : -90 }}
              transition={springSnappy}
              className="flex text-muted-foreground"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </motion.span>
            <span>手动合约下单</span>
          </GlassButton>
        )}
        {!isExpanded && (
          <span className="text-[11px] text-muted-foreground font-tabular">
            可用 {formatUsd(availableBalance)} USDT
          </span>
        )}
        {isExpanded && (
          <GlassTabs<OrderType>
            size="sm"
            aria-label="委托类型"
            value={orderType}
            options={[{ value: 'MARKET', label: <span>市价委托</span> }, { value: 'LIMIT', label: <span>限价委托</span> }]}
            onValueChange={(type) => {
              setOrderType(type);
              if (type === 'LIMIT' && !limitPrice) setLimitPrice(String(ticker.lastPrice));
            }}
          />
        )}
      </div>

      <AnimatePresence initial={false}>
      {isExpanded && (
      <motion.div
        key="trade-body"
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }}
        transition={springGentle}
        className="overflow-hidden"
      >
      <div className="pt-3">
      {subAccounts.length > 0 && <label className="mb-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
        交易账户
        <select className="min-w-0 flex-1 rounded-md border border-border bg-secondary px-2 py-1 text-foreground"
          value={account} onChange={event => { setAccount(event.target.value); setErrorMsg(''); }}>
          <option value="">AI 交易账户</option>
          {subAccounts.map(a => <option key={a.id} value={a.id} disabled={!a.allowFutures}>{a.name}</option>)}
        </select>
      </label>}
      {/* 杠杆选择条 */}
      <div className="mb-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1 text-muted-foreground">
            <SlidersHorizontal className="h-3 w-3" /> 杠杆倍数
          </span>
          <span className="font-semibold text-warning font-tabular">{leverage}x 逐仓模拟</span>
        </div>
        <GlassTabs
          size="sm"
          aria-label="杠杆倍数"
          value={String(leverage)}
          options={leverages.map(value => ({ value: String(value), label: `${value}x` }))}
          onValueChange={value => setLeverage(Number(value))}
          className="w-full [&_button]:flex-1 [&_button]:px-1"
          highlightClassName="bg-warning/25"
        />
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
                <GlassButton size="sm" material="tinted"
                  type="button"
                  onClick={() => setLimitPrice(String(ticker.lastPrice))}
                  className="text-ai hover:text-ai cursor-pointer"
                >
                  <span>填入最新价</span>
                </GlassButton>
              </div>
              <GlassInput size="sm" clearable={false}
                type="number"
                step="any"
                aria-label="委托价格 (USDT)"
                value={limitPrice}
                onValueChange={setLimitPrice}
                className="min-w-0 w-full!"
                inputClassName="font-tabular text-foreground"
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
        <GlassInput size="sm" clearable={false}
          type="number"
          step="any"
          aria-label="委托数量"
          value={sizeInput ?? ''}
          onValueChange={setSizeInput}
          className="min-w-0 w-full!"
          inputClassName="font-tabular text-foreground"
        />
        <div className="mt-1.5 text-[11px] text-muted-foreground font-tabular">单笔名义上限 {formatUsd(maxSingleOrderUsd)} USDT</div>
        <GlassButtonGroup size="sm" aria-label="快捷下单比例" className="mt-1.5 w-full">
          {SIZE_PCTS.map(pct => (
            <GlassButtonGroupItem key={pct} className="min-w-0 flex-1 px-1!" onClick={() => handleQuickPct(pct)}>
              {pct * 100}%
            </GlassButtonGroupItem>
          ))}
        </GlassButtonGroup>
      </div>

      {/* 止盈止损折叠区 */}
      <div className="mb-3">
        <GlassButton size="sm" material="tinted"
          type="button"
          onClick={() => setShowTpSl(!showTpSl)}
          className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <ChevronDown
            className={cn('h-3.5 w-3.5 transition-transform', showTpSl && 'rotate-180')}
          />
          <span>附带止盈 / 止损 (TP/SL)</span>
        </GlassButton>

        <AnimatePresence initial={false}>
          {showTpSl && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-2 grid grid-cols-2 gap-2 font-tabular">
                <GlassInput size="sm" clearable={false}
                  type="number"
                  step="any"
                  placeholder="止盈价 TP"
                  value={takeProfit}
                  onValueChange={setTakeProfit}
                  className="min-w-0 w-full!"
                  inputClassName="font-tabular text-buy"
                />
                <GlassInput size="sm" clearable={false}
                  type="number"
                  step="any"
                  placeholder="止损价 SL"
                  value={stopLoss}
                  onValueChange={setStopLoss}
                  className="min-w-0 w-full!"
                  inputClassName="font-tabular text-sell"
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
        <GlassButton size="sm" material="tinted"
          type="button"
          onClick={() => handleSubmit('LONG')}
          className="h-auto! flex-col gap-0! rounded-lg bg-buy py-2 text-xs font-semibold text-background shadow-sm shadow-buy/20 hover:bg-buy transition-colors cursor-pointer"
        >
          <span>买入 / 开多</span>
          <div className="text-[10px] font-normal opacity-80 font-tabular">
            {formatPrice(asks[0]?.price ?? ticker.lastPrice, activeSymbol)}
          </div>
        </GlassButton>

        <GlassButton size="sm" material="tinted"
          type="button"
          onClick={() => handleSubmit('SHORT')}
          className="h-auto! flex-col gap-0! rounded-lg bg-sell py-2 text-xs font-semibold text-foreground shadow-sm shadow-sell/20 hover:bg-sell transition-colors cursor-pointer"
        >
          <span>卖出 / 开空</span>
          <div className="text-[10px] font-normal opacity-85 font-tabular">
            {formatPrice(bids[0]?.price ?? ticker.lastPrice, activeSymbol)}
          </div>
        </GlassButton>
      </div>
      </div>
      </motion.div>
      )}
      </AnimatePresence>
    </section>
  );
}
