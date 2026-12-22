import { useShallow } from 'zustand/react/shallow';
import { useEffect, useState } from 'react';
import { ArrowLeftRight, CircleStop, History, Plus, ShieldCheck, Wallet, WalletCards } from 'lucide-react';
import { MAX_SUB_ACCOUNTS, useAiProStore } from '@/shared/ai-pro/aiProStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { dailyNet } from '@/shared/paper-engine/accountRisk';
import { calcOrderMargin, calcPositionMetrics, subAccountCash, usePaperStore } from '@/shared/paper-engine/paperStore';
import { AccountDialog, TransferModal } from './TransferModal';
import { Permissions, RiskControls, Switch, Whitelist } from './RiskControls';

function CreateAccount({ done, close }: { done: (id: string) => void; close: () => void }) {
  const create = useAiProStore(s => s.createSubAccount);
  const [name, setName] = useState('');
  const [allow, setAllow] = useState(true);
  const [error, setError] = useState('');
  return (
    <AccountDialog title="创建子账户" close={close}>
      <form className="space-y-4" onSubmit={e => {
        e.preventDefault();
        const result = create(name, allow);
        if (result.id) done(result.id);
        else setError(result.error ?? '创建失败');
      }}>
        <label className="block">子账户名称
          <input required maxLength={40} placeholder="例如 BTC 趋势策略" value={name}
            onChange={e => { setName(e.target.value); setError(''); }}
            className="mt-2 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-ring" />
        </label>
        <div className="flex items-center justify-between">允许合约交易
          <Switch name="允许合约交易" checked={allow} toggle={() => setAllow(!allow)} />
        </div>
        <p className="leading-5 text-muted-foreground">初始余额为零。创建后可从主账户或 AI 交易账户划入资金。</p>
        {error && <p role="alert" className="text-sell">{error}</p>}
        <button className="w-full rounded-lg bg-primary py-2.5 font-semibold text-primary-foreground">创建子账户</button>
      </form>
    </AccountDialog>
  );
}

function AuditLog() {
  const logs = useAiProStore(s => s.auditLogs);
  const [expanded, expand] = useState(false);
  const labels = { STRATEGY: '策略', TRANSFER: '账户', DEPLOY: '部署', RISK: '风控', KILL_SWITCH: '熔断' };
  return (
    <section className="rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><History size={16} />操作记录</h2>
        {logs.length > 4 && <button onClick={() => expand(!expanded)}
          className="text-muted-foreground hover:text-foreground">{expanded ? '收起' : '查看全部'}</button>}
      </div>
      {!logs.length && <div className="pt-5 text-muted-foreground">暂无账户操作记录</div>}
      <ol className="mt-2 max-h-80 divide-y divide-border/60 overflow-y-auto">
        {(expanded ? logs : logs.slice(0, 4)).map(log => (
          <li key={log.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 last:pb-0">
            <span className={cn('text-[11px] text-muted-foreground', log.severity === 'CRITICAL' && 'text-sell',
              log.severity === 'WARNING' && 'text-warning')}>{labels[log.category]}</span>
            <div className="min-w-0 flex-1 basis-40 break-words">
              <div>{log.summary}</div>
              {log.detail && <div className="mt-1 leading-5 text-muted-foreground">{log.detail}</div>}
            </div>
            <time className="text-[11px] text-muted-foreground font-tabular">{new Date(log.timestamp).toLocaleString()}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Funds({ transfer, create }: { transfer: (id: string) => void; create: () => void }) {
  const main = usePaperStore(s => s.mainBalance);
  const available = usePaperStore(s => s.availableBalance);
  const reserved = usePaperStore(subAccountCash);
  const accounts = usePaperStore(s => s.subAccounts);
  const positions = usePaperStore(s => s.positions);
  const orders = usePaperStore(s => s.openOrders);
  const prices = useMarketStore(useShallow(s => positions.map(p => {
    const quote = s.tickers[p.symbol];
    return quote?.lastPrice > 0 ? quote.lastPrice : quote?.markPrice;
  })));
  const toggle = useAiProStore(s => s.setSubFutures);
  const deployments = useAiProStore(s => s.deployments);
  const settlement = usePaperStore(s => s.dailySettlement);
  const dailyLimit = useAiProStore(s => s.guardrails.maxDailyLossUsd);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const today = dailyNet(settlement, now);
  const usage = Math.min(100, Math.max(0, -today / dailyLimit * 100));
  const frozen = orders.reduce((sum, o) => sum + calcOrderMargin(o), 0);
  const margin = positions.reduce((sum, p) => sum + p.margin, 0);
  const unrealized = positions.reduce((sum, p, index) =>
    sum + calcPositionMetrics(p, prices[index]).unrealizedPnl, 0);
  const equity = available + reserved + frozen + margin + unrealized;
  return (
    <>
      <section className="@container/funds overflow-hidden rounded-xl border border-border bg-card font-tabular">
        <div className="grid gap-5 p-5 @[540px]/funds:grid-cols-[1fr_1fr]">
          <div>
            <h2 className="mb-2 flex items-center gap-1.5 text-muted-foreground"><Wallet size={15} />AI 交易账户权益 · USDT</h2>
            <div className="text-2xl font-semibold tracking-tight @[540px]/funds:text-[28px]">{formatUsd(equity)}</div>
            <div className="mt-2 text-muted-foreground">未实现盈亏
              <span className={cn('ml-2', unrealized > 0 ? 'text-buy' : unrealized < 0 ? 'text-sell' : 'text-foreground')}>
                {formatSignedUsd(unrealized)}
              </span>
            </div>
          </div>
          <div className="space-y-2 self-center">
            <div className="flex justify-between gap-2 text-muted-foreground">
              <span>今日已实现盈亏 · 全市场</span><span className="text-[11px]">UTC</span>
            </div>
            <div className={cn('text-lg font-semibold', today > 0 && 'text-buy', today < 0 && 'text-sell')}>{formatSignedUsd(today)}</div>
            <div className="h-1 overflow-hidden rounded-full bg-secondary">
              <div className={cn('h-full rounded-full', usage >= 100 ? 'bg-sell' : 'bg-warning')} style={{ width: usage + '%' }} />
            </div>
            <div className="flex flex-wrap justify-between gap-1 text-[11px] text-muted-foreground">
              <span>{usage >= 100 ? '已暂停新增交易' : '日亏额度使用 ' + usage.toFixed(1) + '%'}</span>
              <span>上限 {formatUsd(dailyLimit)} U</span>
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-4 border-y border-border/70 bg-muted/40 px-5 py-4 @[540px]/funds:grid-cols-4">
          {[['AI 账户可用', available], ['子账户可用', reserved], ['持仓保证金', margin], ['挂单冻结', frozen]].map(([label, value]) =>
            <div key={label}><dt className="text-muted-foreground">{label}</dt>
              <dd className="mt-1.5 text-sm font-medium">{formatUsd(Number(value))}</dd>
            </div>)}
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <span className="text-muted-foreground">主账户余额 <b className="ml-1 text-sm font-medium text-foreground">{formatUsd(main)} USDT</b></span>
          <button type="button" onClick={() => transfer('AI')} className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-2 font-medium hover:bg-accent">
            <ArrowLeftRight size={13} />资金划转
          </button>
        </div>
      </section>
      <section className="@container/funds rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">策略子账户
            <span className="text-xs font-normal text-muted-foreground font-tabular">{accounts.length} / {MAX_SUB_ACCOUNTS}</span>
          </h2>
          <button type="button" onClick={create} disabled={accounts.length >= MAX_SUB_ACCOUNTS}
            className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40">
            <Plus size={14} />创建子账户
          </button>
        </div>
        {!accounts.length && (
          <div className="flex flex-col items-center gap-2 pb-5 pt-8 text-center">
            <WalletCards className="mb-1 text-muted-foreground" size={25} strokeWidth={1.5} />
            <h3 className="text-sm font-medium">还没有子账户</h3>
            <p className="leading-5 text-muted-foreground">为不同策略分配资金，独立核算保证金和盈亏。</p>
          </div>
        )}
        <div className="divide-y divide-border">
          {accounts.map(account => {
            const occupied = positions.filter(p => p.subAccountId === account.id).reduce((sum, p) => sum + p.margin, 0)
              + orders.filter(o => o.subAccountId === account.id).reduce((sum, o) => sum + calcOrderMargin(o), 0);
            const count = deployments.filter(d => d.subAccountId === account.id && d.status === 'RUNNING').length;
            return (
              <div key={account.id} className="grid items-center gap-4 py-4 last:pb-0 @[640px]/funds:grid-cols-[1fr_2fr_auto]">
                <div className="min-w-0">
                  <h3 translate="no" title={account.name} className="truncate text-sm font-medium">{account.name}</h3>
                  <span className="mt-1 block text-[11px] text-muted-foreground">{count} 个策略运行中</span>
                </div>
                <dl className="grid grid-cols-3 gap-2 font-tabular">
                  <div><dt className="text-muted-foreground">可用</dt><dd className="mt-1">{formatUsd(account.balanceUsd)}</dd></div>
                  <div><dt className="text-muted-foreground">占用</dt><dd className="mt-1">{formatUsd(occupied)}</dd></div>
                  <div><dt className="text-muted-foreground">已实现盈亏</dt>
                    <dd className={cn('mt-1', account.realizedPnlUsd > 0 && 'text-buy', account.realizedPnlUsd < 0 && 'text-sell')}>
                      {formatSignedUsd(account.realizedPnlUsd)}
                    </dd>
                  </div>
                </dl>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">合约
                    <Switch name={account.name + ' 合约权限'} checked={account.allowFutures}
                      toggle={() => toggle(account.id, !account.allowFutures)} />
                  </span>
                  <button onClick={() => transfer(account.id)} className="rounded-lg border border-border px-3 py-1.5 hover:bg-secondary">划转</button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

export function AiAccountRiskPage() {
  const halted = useAiProStore(s => s.killSwitchActive);
  const [dialog, open] = useState<'create' | 'halt' | 'transfer'>();
  const [target, setTarget] = useState('AI');
  const close = () => open(undefined);
  const transfer = (id: string) => { setTarget(id); open('transfer'); };
  return (
    <main className="@container/risk h-full min-h-0 overflow-y-auto bg-background/60 text-xs text-foreground">
      <div className="mx-auto max-w-[1340px] space-y-4 p-3 @[680px]/risk:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <ShieldCheck size={21} />账户总览
            <span className="border-l border-border pl-3 text-xs font-normal text-muted-foreground">模拟交易</span>
          </h1>
          <button onClick={() => open('halt')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sell/35 px-3 py-2 font-medium text-sell hover:bg-sell/10">
            <CircleStop size={15} />{halted ? '解除 AI 熔断' : '紧急熔断'}
          </button>
        </header>
        {halted && <p role="status" className="rounded-lg bg-sell/10 p-3 text-sell">AI 交易已熔断，解除后需手动恢复策略。</p>}
        <div className="grid items-start gap-4 @[940px]/risk:grid-cols-[minmax(0,1.65fr)_minmax(365px,1fr)]">
          <div className="contents @[940px]/risk:grid @[940px]/risk:min-w-0 @[940px]/risk:gap-4">
            <Funds transfer={transfer} create={() => open('create')} />
            <div className="order-last"><AuditLog /></div>
          </div>
          <div className="@container grid min-w-0 gap-4">
            <RiskControls />
            <Whitelist />
            <Permissions />
          </div>
        </div>
      </div>
      {dialog === 'transfer' && <TransferModal target={target} close={close} />}
      {dialog === 'create' && <CreateAccount done={transfer} close={close} />}
      {dialog === 'halt' && <AccountDialog title={halted ? '解除 AI 熔断' : '紧急熔断'} close={close}>
        <p className="mb-5 leading-5 text-muted-foreground">{halted ? '解除后需手动恢复策略。' : '将停止自动交易，暂停全部 AI 策略，撤销 AI 挂单并平掉 AI 仓位。无报价的仓位将在行情恢复后平仓。'}</p>
        <div className="flex justify-end gap-2">
          <button onClick={close} className="rounded-lg bg-secondary px-4 py-2">取消</button>
          <button onClick={() => {
            const ai = useAiProStore.getState();
            if (halted) ai.resetKillSwitch();
            else ai.triggerKillSwitch();
            close();
          }} className="rounded-lg bg-sell px-4 py-2 font-medium text-sell-foreground">{halted ? '确认解除' : '确认熔断'}</button>
        </div>
      </AccountDialog>}
    </main>
  );
}
