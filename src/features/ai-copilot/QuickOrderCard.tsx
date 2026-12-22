import { subscribeCandles } from '@/shared/binance/candleFeed';
import { useEffect, useRef, useState } from 'react';
import { sizeDigits } from '@/shared/binance/contracts';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice } from '@/shared/lib/cn';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { baseSize, quickPrice, type QuickOrder } from './quickOrder';

export function QuickOrderCard({ order, onEdit, onDone }: { order: QuickOrder; onEdit:(order:QuickOrder)=>void; onDone: (message: string) => void }) {
  const { symbol, side, unit, stopLoss, takeProfit, reduction } = order;
  const base = symbol.slice(0, -4);
  // A candle subscriber also registers this contract with the shared live trade stream.
  useEffect(() => {
    if (['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].includes(symbol)) return;
    return subscribeCandles(symbol, '1m', () => {});
  }, [symbol]);
  const precision = useMarketStore(s => s.contracts.includes(symbol) ? sizeDigits(symbol) : undefined);
  const digits = precision ?? (base === 'BTC' ? 3 : base === 'ETH' ? 2 : base === 'SOL' ? 1 : 0);
  const [input, setQuantity] = useState(order.quantity);
  const quantity = input ?? (1 / 10 ** digits).toFixed(digits);
  const [multiple, setMultiple] = useState(order.leverage);
  const [error, setError] = useState('');
  const done = useRef(false);
  const price = useMarketStore(s => quickPrice(symbol, s.tickers[symbol]));
  const leverage = Number(multiple);
  const cash = unit === 'NOTIONAL' || unit === 'MARGIN';
  const sizeAt = (quote:number) => baseSize(unit,Number(quantity),quote,leverage,digits);
  const valid = Number(quantity)>0 && Number.isFinite(Number(quantity)) && /^\d+(\.\d+)?$/.test(quantity)
    && (cash || (quantity.split('.')[1]?.length ?? 0) <= digits) && /^\d+$/.test(multiple)
    && Number.isSafeInteger(leverage) && leverage > 0;
  const size = price ? sizeAt(price) : 0;
  const protectionValid = (quote:number) => (stopLoss===undefined || (side==='LONG'?stopLoss<quote:stopLoss>quote))
    && (takeProfit===undefined || (side==='LONG'?takeProfit>quote:takeProfit<quote));
  const label = symbol + (side === 'LONG' ? ' 开多' : ' 开空');

  function confirm() {
    if (done.current || !valid) return;
    const executionPrice = quickPrice(symbol, useMarketStore.getState().tickers[symbol]);
    if (!executionPrice) return setError('行情已过期，请等待更新后再确认。');
    const size = sizeAt(executionPrice);
    if (!(size>0) || !protectionValid(executionPrice) || !useMarketStore.getState().contracts.includes(symbol))
      return setError('请核对合约、下单数量和止盈止损价格。');
    done.current = true;
    const result = usePaperStore.getState().placeOrder({
      symbol, side, size, leverage, executionPrice, source: 'MANUAL', type: 'MARKET', stopLoss, takeProfit,
    });
    if (!result.ok) {
      done.current = false;
      setError(result.error ?? '未成交，请核对委托参数。');
      return;
    }
    onDone(`模拟市价单已成交 · **${label}**\n\n${size} ${base} · ${leverage}× · 成交价 ${formatPrice(executionPrice, symbol)} USDT`);
  }

  if (reduction) {
    const {id,original,percent} = reduction;
    const full = percent===100;
    const closed = full ? original : +(original*percent/100).toFixed(6);
    const action = full ? '平仓' : '减仓';
    function close() {
      if (done.current) return;
      const paper = usePaperStore.getState();
      const p = paper.positions.find(pos=>pos.id===id);
      if (!p || p.pendingCloseReason || p.source!=='MANUAL' || p.subAccountId || p.size!==original ||
          p.symbol!==symbol || p.side!==side) return onDone('仓位已变化，未执行，请重新发起。');
      const quote = quickPrice(symbol,useMarketStore.getState().tickers[symbol]);
      if (!quote) return setError('请等待最新成交价。');
      done.current=true;
      if (full) paper.closePosition(id,quote,'助手确认平仓');
      else paper.partialCloseAndBreakeven(id,quote,percent/100,Date.now(),true);
      const left = usePaperStore.getState().positions.find(pos=>pos.id===id);
      if (full ? !!left : !left || left.size===original) return onDone('未执行，请核对仓位与数量。');
      onDone(`已模拟${action} · ${symbol} ${closed} ${base}，成交价 ${quote} USDT，剩余 ${left?.size??0} ${base}。`);
    }
    return <div className="font-tabular space-y-2 rounded-xl border border-border bg-card p-3">
      <b>{symbol} {side==='LONG'?'多仓':'空仓'} · 模拟{action} {percent}%</b>
      <p>仓位 {id} · 持有 {original} {base}</p>
      <p>平掉 {closed} {base} · 最新价 {price??'等待行情'}</p>
      {error && <p role="alert">{error}</p>}
      <button type="button" onClick={()=>onDone('已取消，未执行。')}>取消</button>
      <button type="button" className="ml-3 rounded bg-secondary p-2 disabled:opacity-40"
        disabled={!price || closed<=0 || (!full && closed>=original)} onClick={close}>确认模拟{action}</button>
    </div>;
  }

  return (
    <div className="font-tabular space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="font-semibold">{label} · 模拟市价单</div>
      <div className="grid grid-cols-2 gap-2">
        <label>{cash ? (unit==='MARGIN'?'保证金（U）':'名义金额（U）') : '数量（'+base+'）'}
          <input className="mt-1 w-full rounded-md border border-border bg-background p-2" inputMode="decimal"
            value={quantity} onChange={e => { setQuantity(e.target.value); onEdit({...order,quantity:e.target.value}); setError(''); }} />
        </label>
        <label>杠杆（倍）
          <input className="mt-1 w-full rounded-md border border-border bg-background p-2" inputMode="numeric"
            value={multiple} onChange={e => { setMultiple(e.target.value); onEdit({...order,leverage:e.target.value}); setError(''); }} />
        </label>
      </div>
      <div className="text-muted-foreground">主账户 · 手动仓 · 止盈 {takeProfit??'未设'} · 止损 {stopLoss??'未设'}</div>
      <div>{price ? `最新价 ${formatPrice(price, symbol)} USDT` : '等待 '+symbol+' 最新成交价…'}
        {price && valid && <div>预计 {size} {base} · 保证金 {(size * price / leverage).toFixed(2)} USDT（另计手续费）</div>}
      </div>
      {cash && <p>按确认时价格向下取整，成交数量可能变化。</p>}
      {price && valid && !size && <p className="text-warning">金额不足一个数量步长，请增加金额。</p>}
      {price && !protectionValid(price) && <p className="text-warning">止盈止损与现价方向冲突，请重新说明价格。</p>}
      {!valid && <p className="text-warning">请输入正数数量（最多 {digits} 位小数）和正整数杠杆。</p>}
      {error && <p role="alert" className="text-sell">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="rounded-lg bg-muted px-4 py-2" onClick={() => onDone('已取消模拟委托，未下单。')}>取消</button>
        <button type="button" disabled={!price || !valid || !size || !protectionValid(price)} onClick={confirm}
          className={cn('flex-1 rounded-lg py-2 font-semibold text-background disabled:opacity-40', side === 'LONG' ? 'bg-buy' : 'bg-sell')}>
          确认模拟{side === 'LONG' ? '开多' : '开空'}
        </button>
      </div>
    </div>
  );
}
