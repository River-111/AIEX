import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, RefreshCw, X } from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { cn, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { cashQuoteDeadline, cashQuoteValid, type CashFill } from '@/shared/paper-engine/cashMarket';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { SPOT_ASSETS, STOCK_ASSETS, type ChartAsset } from './chartAssets';
import { CoinIcon } from './CoinIcon';
import { quotePrice } from './quotePrice';

export type CashQuote = { lastPrice: number; time: number; receivedAt: number };
type TicketProps = { asset: ChartAsset; quote?: CashQuote; refresh: () => void };
type Side = 'buy' | 'sell';

function instrument(asset: ChartAsset) {
  const stock = asset.category === 'stock';
  return {
    market: stock ? 'stock' as const : 'spot' as const,
    stock,
    symbol: stock ? asset.id : asset.id.slice(5),
    unit: stock ? '股' : asset.label.split('/')[0],
    currency: stock ? 'USD' : 'USDT',
  };
}

const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const dateTime = new Intl.DateTimeFormat(undefined, {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

function Fills({ fills, stock }: { fills: CashFill[]; stock: boolean }) {
  return (
    <div className="divide-y divide-border/60">
      {!fills.length && <p className="py-3 text-muted-foreground">{stock ? '暂无股票成交' : '暂无现货成交'}</p>}
      {fills.map((fill, index) => (
        <div key={fill.time + '-' + index} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div>
            <span className={fill.side === 'buy' ? 'text-buy' : 'text-sell'}>{fill.side === 'buy' ? '买入' : '卖出'}</span>
            <b className="ml-2 font-medium">{stock ? fill.symbol : fill.symbol.slice(0, -4)}</b>
            <div className="mt-1 text-[11px] text-muted-foreground">{dateTime.format(fill.time)}</div>
          </div>
          <div className="text-right">
            {quantity.format(fill.size)} × {quotePrice(fill.symbol, fill.price)}
            <div className="mt-1 text-[11px] text-muted-foreground">
              {fill.realizedPnl !== undefined
                ? <span className={fill.realizedPnl < 0 ? 'text-sell' : 'text-buy'}>盈亏 {formatSignedUsd(fill.realizedPnl)}</span>
                : formatUsd(fill.size * fill.price)} {stock ? 'USD' : 'USDT'}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Ticket({ asset, quote, refresh, initialSide = 'buy', compact = false }: TicketProps & {
  initialSide?: Side; compact?: boolean;
}) {
  const { market, stock, symbol, unit, currency } = instrument(asset);
  const wallet = usePaperStore(s => s[market]);
  const limit = useAiProStore(s => s.guardrails.maxSingleOrderUsd);
  const permitted = useAiProStore(s => stock ? s.permissions.allowStockTrading : s.permissions.allowSpotTrading);
  const [side, setSide] = useState(initialSide);
  const [draft, edit] = useState('');
  const [result, report] = useState<{ ok: boolean; text: string }>();
  const [, refreshClock] = useState(0);
  const held = wallet.balances[symbol] ?? 0;
  const price = quote?.lastPrice ?? 0;
  const buying = side === 'buy';
  const size = Number(draft);
  const amount = +(size * price).toFixed(8);
  const valid = quote && Number.isFinite(price) && price > 0
    && cashQuoteValid(market, quote.time, quote.receivedAt, Date.now());
  const precision = stock ? 1 : 1e8;
  const maximum = !valid || (buying && !permitted) ? 0
    : buying ? Math.floor(Math.min(wallet.cash, limit) / price * precision) / precision : held;
  const invalidSize = draft && (!Number.isFinite(size) || size <= 0 || (stock ? !Number.isSafeInteger(size) : +size.toFixed(8) !== size));
  const warning = buying && !permitted ? (stock ? '账户风控已关闭股票买入' : '账户风控已关闭现货买入')
    : invalidSize ? (stock ? '请输入正整数股数' : '请输入有效数量，最多 8 位小数')
    : !buying && size > held ? '可卖数量不足'
    : valid && buying && amount > limit ? '超过单笔金额上限'
    : valid && buying && amount > wallet.cash ? '可用余额不足'
    : valid && draft && !(amount > 0) ? '成交金额过小' : '';
  const canSubmit = valid && !warning && amount > 0;

  // Expire an open ticket even when the feed stalls and no new quote renders.
  useEffect(() => {
    if (!quote) return;
    const deadline = cashQuoteDeadline(market, quote.time, quote.receivedAt);
    const timer = window.setTimeout(() => refreshClock(n => n + 1), Math.max(0, deadline - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [quote, market]);

  function change(value: string) {
    edit(value);
    report(undefined);
  }

  function submit() {
    if (!canSubmit || !quote) return;
    const order = { symbol, side, size, price };
    const paper = usePaperStore.getState();
    const error = stock ? paper.tradeStock(order, quote.time, quote.receivedAt) : paper.tradeSpot(order, quote.time);
    if (error) return report({ ok: false, text: error });
    report({ ok: true, text: '模拟成交 · ' + (buying ? '买入 ' : '卖出 ') + quantity.format(size) + ' ' + unit + ' @ ' + quotePrice(symbol, price) });
    edit('');
  }

  return (
    <form className="space-y-3 text-xs font-tabular" onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CoinIcon asset={asset} className="size-5" />
          <b className="text-sm font-semibold">{asset.label}</b>
          <span className="text-muted-foreground">{stock ? '模拟股票' : '模拟现货'}</span>
        </div>
        <span className="font-medium">{quotePrice(asset.id, quote?.lastPrice)} {currency}</span>
      </div>
      <div className="grid grid-cols-2 rounded-lg bg-muted p-1">
        {(['buy', 'sell'] as const).map(choice => (
          <button key={choice} type="button" aria-pressed={side === choice}
            onClick={() => { setSide(choice); change(''); }}
            className={cn('rounded-md py-1.5 font-medium transition-colors', side !== choice
              ? 'text-muted-foreground hover:text-foreground'
              : choice === 'buy' ? 'bg-buy/15 text-buy' : 'bg-sell/15 text-sell')}>
            {choice === 'buy' ? '买入' : '卖出'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
        <span>可用 <b className="font-medium text-foreground">{formatUsd(wallet.cash)} {currency}</b></span>
        <span>持有 <b className="font-medium text-foreground">{quantity.format(held)} {unit}</b></span>
      </div>
      <label className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2.5 focus-within:border-ring">
        {stock ? '股数' : '数量'}
        <input type="number" aria-label={stock ? '股票数量' : '现货数量'} inputMode={stock ? 'numeric' : 'decimal'}
          min={stock ? 1 : 0.00000001} step={stock ? 1 : 0.00000001} placeholder={stock ? '整股' : '0.00'}
          className="min-w-0 flex-1 bg-transparent text-right text-sm outline-none"
          value={draft} onChange={e => change(e.target.value)} />
        <span className="text-muted-foreground">{unit}</span>
      </label>
      <div className="grid grid-cols-4 gap-1.5">
        {[25, 50, 75, 100].map(pct => {
          const value = pct === 100 ? maximum : Math.floor(Math.round(maximum * precision) * pct / 100) / precision;
          return (
            <button key={pct} type="button" className="rounded-md bg-secondary py-1.5 hover:bg-accent disabled:opacity-40"
              disabled={!value} onClick={() => change(String(value))}>{pct}%</button>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
        <span>市价估算 <b className="font-medium text-foreground">{valid && amount > 0 ? formatUsd(amount) : '—'} {currency}</b></span>
        <span>{buying ? '最多可买' : '可卖'} {valid ? quantity.format(maximum) : '—'} {unit}</span>
      </div>
      {valid ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {stock ? '按最近报价模拟，行情可能延迟' : '币安现货 · 无杠杆'} · {dateTime.format(quote.time)} · 不计手续费
        </p>
      ) : (
        <div className="flex items-center justify-between gap-2 text-warning">
          <span>{quote ? '报价已过期，暂停交易' : '等待报价，暂不可交易'}</span>
          <button type="button" onClick={refresh} className="inline-flex items-center gap-1 hover:underline"><RefreshCw size={12} />刷新</button>
        </div>
      )}
      <button type="submit" disabled={!canSubmit}
        className={cn('w-full rounded-lg py-2.5 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-40',
          buying ? 'bg-buy' : 'bg-sell')}>
        {buying ? '市价买入' : '市价卖出'}
      </button>
      {warning && <p role="alert" className="text-warning">{warning}</p>}
      {result && <p role="status" className={result.ok ? 'text-foreground' : 'text-sell'}>{result.text}</p>}
      {!compact && (
        <section className="border-t border-border pt-3">
          <h4 className="text-muted-foreground">最近成交 · {asset.label}</h4>
          <Fills fills={wallet.fills.filter(f => f.symbol === symbol).slice(0, 3)} stock={stock} />
        </section>
      )}
    </form>
  );
}

export function CashTradeButton({ asset, quote, refresh, holding = false }: TicketProps & { holding?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [side, open] = useState<Side>();
  const { market, symbol } = instrument(asset);
  const held = usePaperStore(s => (s[market].balances[symbol] ?? 0) > 0);

  useEffect(() => {
    if (!side) return;
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, [side]);

  return (
    <>
      <div className="flex items-center gap-1.5">
        {holding ? (
          <button type="button" aria-label={asset.label + ' 交易'} onClick={() => open('sell')}
            className="inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1.5 text-xs hover:bg-accent">
            <ArrowRightLeft size={12} />交易
          </button>
        ) : (
          <>
            <button type="button" onClick={() => open('buy')}
              className="rounded-lg bg-buy/15 px-4 py-2 font-medium text-buy hover:bg-buy/25">买入</button>
            {held && <button type="button" onClick={() => open('sell')}
              className="rounded-lg bg-sell/15 px-4 py-2 font-medium text-sell hover:bg-sell/25">卖出</button>}
          </>
        )}
      </div>
      {side && (
        <dialog ref={dialog} aria-label="模拟市价交易" onCancel={() => open(undefined)}
          className="m-auto w-[min(380px,94vw)] rounded-2xl border border-border bg-popover p-5 text-foreground shadow-2xl backdrop:bg-background/70">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold">模拟市价交易</h2>
            <button type="button" aria-label="关闭" onClick={() => open(undefined)} className="rounded p-1 hover:bg-secondary"><X size={16} /></button>
          </div>
          <Ticket asset={asset} quote={quote} refresh={refresh} initialSide={side} compact />
        </dialog>
      )}
    </>
  );
}

export function CashTradingPanel({ asset, quotes, view, refresh }: {
  asset: ChartAsset;
  quotes: Record<string, CashQuote>;
  view: 'trade' | 'holdings' | 'history';
  refresh: () => void;
}) {
  const { market, stock, currency } = instrument(asset);
  const wallet = usePaperStore(s => s[market]);
  const holdings = (stock ? STOCK_ASSETS : SPOT_ASSETS).filter(a => wallet.balances[instrument(a).symbol] > 0);
  if (view === 'trade') {
    return <div className="px-3.5 pt-3.5 pb-14"><Ticket asset={asset} quote={quotes[asset.id]} refresh={refresh} /></div>;
  }
  return (
    <section className="px-3.5 pt-3 pb-14 text-xs font-tabular">
      <header className="flex flex-wrap justify-between gap-2 border-b border-border pb-3">
        <h3 className="font-semibold">{stock ? '模拟股票' : '模拟现货'} · {view === 'history' ? '成交记录' : '持仓'}</h3>
        <span className="text-muted-foreground">可用 {formatUsd(wallet.cash)} {currency}</span>
      </header>
      {view === 'history' ? <Fills fills={wallet.fills} stock={stock} /> : (
        <div className="divide-y divide-border">
          {!holdings.length && <p className="py-5 text-center text-muted-foreground">{stock ? '暂无股票持仓' : '暂无现货持仓'}</p>}
          {holdings.map(item => {
            const { symbol, unit } = instrument(item);
            const held = wallet.balances[symbol];
            const basis = wallet.cost[symbol];
            const quote = quotes[item.id];
            const value = quote && held * quote.lastPrice;
            const pnl = value != null && basis != null ? value - basis : undefined;
            return (
              <div key={symbol} className="space-y-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2"><CoinIcon asset={item} className="size-4" />
                    <b>{item.label}</b> {quantity.format(held)} {unit}
                  </span>
                  <CashTradeButton asset={item} quote={quote} refresh={refresh} holding />
                </div>
                <dl className="grid grid-cols-3 gap-2">
                  <div><dt className="text-muted-foreground">持仓均价</dt>
                    <dd className="mt-1">{basis == null ? '—' : quotePrice(item.id, basis / held)}</dd></div>
                  <div><dt className="text-muted-foreground">市值 ({currency})</dt>
                    <dd className="mt-1">{value == null ? '—' : formatUsd(value)}</dd></div>
                  <div className="text-right"><dt className="text-muted-foreground">未实现盈亏</dt>
                    <dd className={cn('mt-1', pnl != null && pnl !== 0 && (pnl > 0 ? 'text-buy' : 'text-sell'))}>
                      {pnl == null ? '—' : formatSignedUsd(pnl)}
                    </dd></div>
                </dl>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
