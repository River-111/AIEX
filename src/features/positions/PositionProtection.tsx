import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { calcPositionMetrics, calcPositionSettlement, usePaperStore, type Position } from '@/shared/paper-engine/paperStore';

type Field = 'takeProfit' | 'stopLoss';

export function PositionProtection({ position, focus, close }: {
  position: Position;
  focus: Field;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [initial] = useState(position);
  const [draft, setDraft] = useState({
    takeProfit: String(position.takeProfit ?? ''),
    stopLoss: String(position.stopLoss ?? ''),
  });
  const [error, setError] = useState('');
  const price = useMarketStore(s => s.tickers[position.symbol]?.lastPrice);
  const long = position.side === 'LONG';
  const { liqPrice } = calcPositionMetrics(position, price);
  const stop = Number(draft.stopLoss);
  const beyondLiquidation = stop > 0 && (long ? stop <= liqPrice : stop >= liqPrice);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLInputElement>('input[name="' + focus + '"]')?.focus();
    return () => node.close();
  }, [focus]);

  const changed = (field: Field) => draft[field] && Number(draft[field]) !== initial[field]
    ? Number(draft[field]) : undefined;
  const takeProfit = changed('takeProfit');
  const stopLoss = changed('stopLoss');

  function save() {
    const paper = usePaperStore.getState();
    const current = paper.positions.find(p => p.id === position.id);
    if (current !== initial) {
      setError('持仓已变动，请关闭后重新设置');
      return;
    }
    const latest = useMarketStore.getState().tickers[position.symbol]?.lastPrice;
    const result = paper.setProtection(position.id, { takeProfit, stopLoss }, latest);
    if (result.ok) close();
    else setError(result.error ?? '设置失败');
  }

  return (
    <dialog ref={dialog} aria-label="设置止盈止损" onCancel={close}
      className="m-auto w-[min(400px,94vw)] rounded-2xl border border-border bg-popover p-5 text-foreground shadow-2xl backdrop:bg-background/70">
      <form onSubmit={event => { event.preventDefault(); save(); }} className="space-y-4 text-xs font-tabular">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">设置止盈止损</h2>
          <button type="button" aria-label="关闭" onClick={close} className="rounded p-1 hover:bg-secondary"><X size={16} /></button>
        </div>
        <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-secondary p-3">
          <span>{position.symbol} <b className={long ? 'text-buy' : 'text-sell'}>{long ? '多' : '空'} {position.leverage}x</b></span>
          <span>最新价 {formatPrice(price, position.symbol)}</span>
        </div>
        {(['takeProfit', 'stopLoss'] as const).map(field => {
          const profit = field === 'takeProfit';
          const above = profit === long;
          const amount = Number(draft[field]);
          const net = amount > 0 ? calcPositionSettlement(position, amount).netRealizedPnl : undefined;
          return (
            <label key={field} className="block">
              <span className="mb-1.5 flex items-center justify-between gap-2">
                <span className="font-medium">{profit ? '止盈价' : '止损价'} (USDT)</span>
                {net !== undefined && <span className={net >= 0 ? 'text-buy' : 'text-sell'}>预计盈亏 {formatSignedUsd(net)} U</span>}
              </span>
              <input name={field} type="number" min="0" step="any" inputMode="decimal"
                required={!!position[field]} value={draft[field]}
                onChange={event => { setDraft({ ...draft, [field]: event.target.value }); setError(''); }}
                placeholder={above ? '高于最新价' : '低于最新价'}
                className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-ring" />
            </label>
          );
        })}
        {beyondLiquidation && <p className="leading-5 text-warning">
          预估强平价 {formatPrice(liqPrice, position.symbol)}，可能先于止损触发。
        </p>}
        {error && <p className="text-sell" role="alert">{error}</p>}
        <button className="w-full rounded-lg bg-primary py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50" disabled={takeProfit === undefined && stopLoss === undefined}>保存止盈止损</button>
      </form>
    </dialog>
  );
}
