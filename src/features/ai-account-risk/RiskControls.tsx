import { useState } from 'react';
import { Check, LockKeyhole, Search, SlidersHorizontal, X } from 'lucide-react';
import { MAX_CONCURRENT_STRATEGIES, useAiProStore } from '@/shared/ai-pro/aiProStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn } from '@/shared/lib/cn';

export function Switch({ name, checked, toggle }: { name: string; checked: boolean; toggle: () => void }) {
  return (
    <button type="button" role="switch" aria-label={name} aria-checked={checked} onClick={toggle}
      className={cn('inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors',
        checked ? 'bg-foreground' : 'bg-muted-foreground/40')}>
      <span className={cn('size-4 rounded-full bg-background shadow-sm transition-transform', checked && 'translate-x-4')} />
    </button>
  );
}

const fields = [
  { key: 'maxSingleOrderUsd', label: '单笔名义金额上限', unit: 'USDT', min: 100, step: 0.01 },
  { key: 'maxDailyLossUsd', label: '单日亏损上限', unit: 'USDT', min: 50, step: 0.01 },
  { key: 'maxLeverage', label: '合约杠杆上限', unit: '×', min: 1, step: 1, max: 20 },
  { key: 'maxPriceDeviationPct', label: '委托价最大偏离', unit: '%', min: 0.2, step: 0.1, max: 5 },
  { key: 'maxConcurrentStrategies', label: '策略部署上限', unit: '个', min: 1, step: 1, max: MAX_CONCURRENT_STRATEGIES },
] as const;

export function RiskControls() {
  const limits = useAiProStore(s => s.guardrails);
  const update = useAiProStore(s => s.updateGuardrails);
  const deployed = useAiProStore(s => s.deployments.filter(d => d.status !== 'DEACTIVATED').length);
  const [draft, setDraft] = useState<Partial<Record<typeof fields[number]['key'], string>>>({});
  const [saved, setSaved] = useState(false);
  const dirty = Object.keys(draft).length > 0;
  const overQuota = Number(draft.maxConcurrentStrategies ?? limits.maxConcurrentStrategies) < deployed;
  return (
    <form onSubmit={e => {
      e.preventDefault();
      if (overQuota) return;
      update(Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)])));
      setDraft({});
      setSaved(true);
    }} className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal size={16} />策略风控限额</h2>
        <button disabled={!dirty || overQuota}
          className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:opacity-90 disabled:bg-secondary disabled:text-muted-foreground">
          {saved ? '已保存' : '保存限额'}
        </button>
      </div>
      <p className="mt-2 leading-5 text-muted-foreground">合约、现货和股票共用单笔金额与日亏上限。模拟风控按 1 USD 等值 1 USDT 计算。</p>
      <div className="mt-4 grid gap-x-3 gap-y-4 @[350px]:grid-cols-2">
        {fields.map(field => (
          <label key={field.key} className="min-w-0">
            <span className="text-muted-foreground">{field.label}</span>
            <span className="mt-1.5 flex items-center rounded-lg border border-border bg-muted px-3 focus-within:border-ring">
              <input required type="number" min={field.min} max={'max' in field ? field.max : undefined} step={field.step}
                value={draft[field.key] ?? limits[field.key]} aria-label={field.label}
                onChange={event => { setDraft({ ...draft, [field.key]: event.target.value }); setSaved(false); }}
                className="min-w-0 flex-1 bg-transparent py-2 text-sm font-medium font-tabular outline-none" />
              <span className="text-[11px] text-muted-foreground">{field.unit}</span>
            </span>
          </label>
        ))}
        <p className={cn('self-end pb-1 leading-5 font-tabular', overQuota ? 'text-sell' : 'text-muted-foreground')}>
          已部署 {deployed} 个，含暂停中策略{overQuota && '。请先停用超额策略。'}
        </p>
      </div>
    </form>
  );
}

export function Permissions() {
  const permissions = useAiProStore(s => s.permissions);
  const update = useAiProStore(s => s.updatePermissions);
  const futures = permissions.allowFuturesTrading && permissions.futuresConfirmed;
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">交易权限</h2>
      <div className="mt-2 divide-y divide-border/70">
        <div className="flex items-center justify-between gap-3 py-3">
          <span>合约开仓</span>
          <Switch name="合约开仓" checked={futures}
            toggle={() => update({ allowFuturesTrading: !futures, futuresConfirmed: !futures })} />
        </div>
        <div className="flex items-center justify-between gap-3 py-3">
          <span>现货买入</span>
          <Switch name="现货买入" checked={permissions.allowSpotTrading}
            toggle={() => update({ allowSpotTrading: !permissions.allowSpotTrading })} />
        </div>
        <div className="flex items-center justify-between gap-3 py-3">
          <span>股票买入</span>
          <Switch name="股票买入" checked={permissions.allowStockTrading}
            toggle={() => update({ allowStockTrading: !permissions.allowStockTrading })} />
        </div>
        <div className="flex items-center justify-between gap-3 py-3">
          <span>AI 决策与自动交易研判</span>
          <Switch name="AI 决策与自动交易研判" checked={permissions.allowMarketAnalysis}
            toggle={() => update({ allowMarketAnalysis: !permissions.allowMarketAnalysis })} />
        </div>
        <div className="flex items-center gap-1.5 pt-3 text-muted-foreground">
          <LockKeyhole size={13} /> AI 无权划转资金或提现
        </div>
      </div>
    </section>
  );
}

export function Whitelist() {
  const contracts = useMarketStore(s => s.contracts);
  const list = useAiProStore(s => s.guardrails.symbolWhitelist);
  const toggle = useAiProStore(s => s.toggleWhitelistSymbol);
  const [query, search] = useState('');
  const options = contracts.filter(symbol => !list.includes(symbol) && symbol.toUpperCase().includes(query.trim().toUpperCase()));
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">AI 交易币种白名单
        <span className="text-xs font-normal text-muted-foreground font-tabular">已选 {list.length}</span>
      </h2>
      <div className="my-3 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
        {list.map(symbol => (
          <button key={symbol} type="button" aria-label={'移除 ' + symbol} disabled={list.length === 1}
            title={list.length === 1 ? '至少保留一个币种' : '移除 ' + symbol} onClick={() => toggle(symbol)}
            className="flex items-center gap-1.5 rounded-md bg-secondary px-2.5 py-1.5 font-medium enabled:hover:bg-accent">
            <Check size={12} className="text-buy" />{symbol}
            {list.length > 1 && <X size={12} className="text-muted-foreground" />}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2.5 focus-within:border-ring">
        <Search size={14} className="text-muted-foreground" />
        <input type="search" value={query} onChange={e => search(e.target.value)} placeholder="搜索合约，点击添加"
          aria-label="搜索合约" className="min-w-0 flex-1 bg-transparent outline-none" />
      </label>
      <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
        {options.slice(0, 40).map(symbol => (
          <button key={symbol} type="button" aria-label={'添加 ' + symbol} onClick={() => { toggle(symbol); search(''); }}
            className="rounded-md border border-border px-2 py-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            {symbol}
          </button>
        ))}
        {!options.length && <p className="py-1 text-muted-foreground">没有可添加的合约</p>}
      </div>
    </section>
  );
}
