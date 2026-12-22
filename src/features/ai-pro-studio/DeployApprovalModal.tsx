import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { paperRuleFor } from '@/shared/ai-pro/paperSignal';
import type { AiStrategy, StrategyDeployment } from '@/shared/ai-pro/types';
import { liveRequest, type Direction, type LiveAccount, type LivePlan, type LiveReceipt, type LiveResult } from '@/shared/ai-pro/toobitLive';
import { cn, formatUsd } from '@/shared/lib/cn';

interface Props {
  strategy: AiStrategy;
  source?: StrategyDeployment;
  onClose: () => void;
  manageOnly?: boolean;
}

const input = 'mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground font-tabular';
const button = 'cursor-pointer rounded-lg border border-border px-3 py-2 font-medium hover:bg-secondary disabled:opacity-40 disabled:cursor-not-allowed';
const action = cn(button, 'bg-warning text-warning-foreground hover:bg-warning/90');
const labels = { LONG: '多仓', SHORT: '空仓', EMA: '下次 EMA 交叉' };

function Receipt({ row }: { row: LiveReceipt }) {
  const uncertain = ['SUBMITTING', 'UNKNOWN'].includes(row.status);
  return (
    <section className="space-y-1 rounded-lg border border-border p-3 font-tabular" role="status">
      <div className="flex justify-between gap-2">
        <b>{row.order.symbol} · {row.action === 'CLOSE' ? '平' : '开'}{labels[row.order.positionSide]}</b>
        <b className={row.status === 'FILLED' ? 'text-buy' : 'text-warning'}>{row.status}</b>
      </div>
      <div>{row.strategy} · 成交 {row.executedQty ?? '待核对'} / {row.order.quantity} 张 · 均价 {row.avgPrice ?? '—'}</div>
      <div className="break-all text-muted-foreground">订单号 {row.orderId ?? '待核对'} · 客户端编号 {row.clientId}</div>
      {uncertain && <p className="text-warning">结果未知，禁止重发。请用上方编号在 Toobit 核对。</p>}
    </section>
  );
}

export function DeployApprovalModal({ strategy, source, onClose, manageOnly }: Props) {
  const rule = source?.paperRule ?? paperRuleFor(strategy);
  const [coin, setCoin] = useState<string>((source?.symbol ?? strategy.symbol).replace(/USDT$/, ''));
  const symbol = coin + '-SWAP-USDT';
  const [token, setToken] = useState('');
  const [account, setAccount] = useState<LiveAccount>();
  const [receipt, setReceipt] = useState<LiveReceipt>();
  const [plan, setPlan] = useState<LivePlan>();
  const [confirm, setConfirm] = useState('');
  const [budget, setBudget] = useState('');
  const [hours, setHours] = useState(8);
  const [stop, setStop] = useState(String(source?.stopLossPct ?? strategy.nodes.find(n => n.id === 'node-exit')?.params.find(p => p.key === 'stopLossPct')?.value ?? ''));
  const [take, setTake] = useState(String(rule?.takeProfitPct ?? ''));
  const [busy, setBusy] = useState(false);
  const [armedId, setArmedId] = useState('');
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const locked = useRef(false);
  const kill = useAiProStore(s => s.killSwitchActive);
  const strategyName = (source?.strategyName ?? strategy.name) + ' · ' + (source?.strategyVersion ?? strategy.version);
  const request = <T,>(op: Parameters<typeof liveRequest>[2], params = {}) => liveRequest<T>(token, symbol, op, params);

  function assertAllowed() {
    const state = useAiProStore.getState();
    if (state.killSwitchActive || !state.permissions.allowFuturesTrading || !state.permissions.futuresConfirmed ||
      !state.guardrails.symbolWhitelist.includes(strategy.symbol) || Number(budget) > state.guardrails.maxSingleOrderUsd ||
      (account && account.leverage > state.guardrails.maxLeverage) ||
      state.strategies.find(s => s.id === strategy.id)?.version !== strategy.version) {
      throw new Error('请检查策略版本、熔断状态、合约权限、白名单、单笔和杠杆限制');
    }
  }

  async function refresh() {
    try {
      const next = await request<LiveAccount>('status');
      setAccount(next);
      setReceipt(next.last);
      setStale(false);
      if (!next.armed) setArmedId('');
    } catch (err) {
      setStale(true);
      throw err;
    }
  }

  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (err) { setError(err instanceof Error ? err.message : '请在交易所核对订单状态'); }
    finally { locked.current = false; setBusy(false); }
  }

  function preview(direction: Direction, close = false) {
    void run(async () => {
      if (!close) assertAllowed();
      setConfirm('');
      const proposal = await request<LivePlan>('preview', {
        action: close ? 'CLOSE' : 'OPEN', direction, budget: Number(budget), leverage: account?.leverage,
        strategy: manageOnly ? '账户手动平仓' : strategyName, stopPct: Number(stop), takePct: Number(take),
        interval: rule?.interval, fast: rule?.fast, slow: rule?.slow, hours,
      });
      setPlan(proposal);
    });
  }

  function submit(approved: LivePlan) {
    void run(async () => {
      if (approved.action === 'OPEN') assertAllowed();
      setPlan(undefined);
      setConfirm('');
      setStale(true);
      setReceipt(undefined);
      const result = await request<LiveResult>('confirm', { id: approved.id, confirm });
      if (result.waiting) setArmedId(approved.id);
      setReceipt(result.receipt);
      await refresh();
    });
  }

  async function disarm() {
    setArmedId('');
    await request('stop');
    await refresh();
  }

  useEffect(() => {
    if (!armedId) return;
    const step = () => void run(async () => {
      try {
        assertAllowed();
        const result = await request<LiveResult>('tick', { id: armedId });
        if (!result.waiting) {
          setArmedId('');
          setReceipt(result.receipt);
          await refresh();
        }
      } catch (err) {
        setArmedId('');
        setStale(true);
        await request('stop').catch(() => {});
        throw err;
      }
    });
    if (kill) step();
    const timer = window.setInterval(step, 10000);
    return () => window.clearInterval(timer);
  }, [armedId, kill]);

  useEffect(() => {
    if (!account || plan || stale || armedId) return;
    const timer = window.setInterval(() => void run(refresh), 12000);
    return () => window.clearInterval(timer);
  }, [account, plan, stale, armedId]);

  const armed = account?.armed;
  const closeModal = () => {
    if (armedId) void request('stop').catch(() => {});
    onClose();
  };
  const missingConnection = !account;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Toobit 实盘" className="fixed inset-0 z-[90] flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="flex max-h-[94vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-xs text-foreground shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="rounded bg-sell/15 px-2 py-1 text-sell">实盘 LIVE</span>Toobit · USDT 永续
            </div>
            <p className="mt-1 truncate text-muted-foreground">{manageOnly ? '实盘账户管理' : strategyName} · {symbol}</p>
          </div>
          <button className={button} disabled={busy} aria-label="关闭实盘窗口" onClick={closeModal}><X className="size-4" /></button>
        </div>
        <div className="space-y-4 overflow-y-auto p-5">
          <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 leading-5 text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p>使用真实资金。模拟余额、仓位与收益不会转入交易所。关闭窗口停止后续信号检查，已发送的委托、持仓和保护单仍在交易所。</p>
          </div>
          {missingConnection && <>
            <ol className="list-inside list-decimal space-y-2 leading-5 text-muted-foreground">
              <li>运行 npm run toobit:setup 在本机配置专用交易密钥和限额。</li>
              <li>在项目目录运行 <code className="text-foreground">npm run toobit</code>，复制终端显示的本次会话连接码。</li>
              <li>仅输入连接码。请勿在网页或聊天中输入 API Key 或 Secret。</li>
            </ol>
            {manageOnly && <label className="block">合约币种（如 BTC）<input className={input} disabled={busy} value={coin} onChange={e => setCoin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></label>}
            <label className="block">本机连接码（32 位）<input type="password" autoComplete="off" disabled={busy} className={input} value={token} onChange={e => setToken(e.target.value.trim())} /></label>
            <button className={cn(action, 'w-full')} disabled={busy || !/^[A-Za-z0-9_-]{32}$/.test(token) || !coin} onClick={() => void run(refresh)}>连接并核对账户 · 不下单</button>
          </>}
          {account && <>
            <section className="space-y-2 rounded-lg border border-border p-3 font-tabular">
              <div className="flex items-center justify-between">
                <span>密钥指纹 {account.accountId}</span>
                <button className={button} disabled={busy || !!plan} onClick={() => void run(refresh)}><RefreshCw className="mr-1 inline size-3" />刷新账户</button>
              </div>
              <div className="flex justify-between text-sm font-semibold"><span>可用 {formatUsd(account.available)} USDT</span>
                <span>{account.marginType === 'ISOLATED' ? '逐仓' : account.marginType} · {account.leverage}×</span></div>
              <p className="text-muted-foreground">单笔上限 {account.maxOrder} U · 杠杆上限 {account.maxLeverage}× · 今日开仓委托 {account.dailyUsed} / {account.maxDaily} U</p>
              <p>挂单 {account.pending} · 生效保护单 {account.protectionCount} · 持仓 {account.positions.length}</p>
              {stale && <p className="text-warning">账户状态待重新核对，请先刷新。</p>}
            </section>
            {receipt && <Receipt row={receipt} />}
            {receipt?.action === 'OPEN' && Number(receipt.executedQty) > 0 && !account.positions.length &&
              <p className="text-warning">开仓有成交，当前未查到持仓。请核对交易所的平仓和保护单记录。</p>}
            {account.positions.map(p => {
              const expected = receipt?.action === 'OPEN' && receipt.order.positionSide === p.direction && Number(receipt.executedQty) > 0 ? receipt.order : undefined;
              const protective = p.stops.find(s => s.type === 'STOP_LOSS');
              const profit = p.stops.find(s => s.type === 'TAKE_PROFIT');
              return <div key={p.direction} className="space-y-2 rounded-lg border border-border p-3 font-tabular">
                <b>{labels[p.direction]} {p.quantity} 张 · 均价 {p.entry} · 浮盈亏 {p.pnl} U</b>
                <p className={protective ? 'text-muted-foreground' : 'text-sell'}>覆盖全部持仓的止损 {protective?.price ?? '未核实，请立即检查 Toobit'} · 止盈 {profit?.price ?? '未核实'}</p>
                {expected && (Number(protective?.price) !== Number(expected.stopLoss) || Number(profit?.price) !== Number(expected.takeProfit)) &&
                  <p className="text-sell">保护单尚未核实或价格不符。最近开仓委托的止损为 {expected.stopLoss}，止盈为 {expected.takeProfit}，请立即在 Toobit 检查。</p>}
                {!plan && <button className={cn(button, 'text-sell')} disabled={busy || stale || !!armed} onClick={() => preview(p.direction, true)}>预览市价平掉全部{labels[p.direction]}</button>}
              </div>;
            })}
            {armed && <div className="space-y-2 rounded-lg border border-warning/40 p-3">
              <p>{armed.symbol} · {armed.strategy} · {armed.budget} U · 到期 {new Date(armed.until).toLocaleString()}</p>
              <p>{armedId ? '正在等待下一次已收盘 EMA 交叉，最多开仓一次。' : '存在待执行授权，请核对原窗口。'}</p>
              <button disabled={busy} className={button} onClick={() => void run(disarm)}>停止信号授权</button>
            </div>}
            {!plan && !armed && !manageOnly && !account.positions.length && <>
              {source && <p className="text-muted-foreground">只沿用策略参数。原模拟实例独立运行，如需暂停请在策略管理操作。</p>}
              <div className="grid grid-cols-3 gap-2">
                <label>单笔名义金额 U<input type="number" min="0" className={input} value={budget} disabled={busy} onChange={e => setBudget(e.target.value)} /></label>
                <label>止损 %<input type="number" className={input} value={stop} disabled={busy} onChange={e => setStop(e.target.value)} /></label>
                <label>止盈 %<input type="number" className={input} value={take} disabled={busy} onChange={e => setTake(e.target.value)} /></label>
              </div>
              <p className="leading-5 text-muted-foreground">仅支持逐仓。开仓按 Toobit 买一或卖一限价立即成交，剩余取消。附带市价止损和止盈，触发价格按委托价计算。模拟盘的日亏损限制不适用于实盘。</p>
              <div className="grid grid-cols-2 gap-2">
                {(['LONG','SHORT'] as const).map(d => <button key={d} className={cn(button, d === 'LONG' ? 'text-buy' : 'text-sell')} disabled={busy || stale || kill || !budget} onClick={() => preview(d)}>预览开{labels[d]}</button>)}
              </div>
              {rule && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <span>EMA {rule.fast}/{rule.slow} · {rule.interval} 收盘</span>
                <select className="rounded border border-border bg-card p-2" disabled={busy} value={hours} onChange={e => setHours(Number(e.target.value))}>{[1,8,24].map(h => <option key={h} value={h}>{h} 小时</option>)}</select>
                <button className={button} disabled={busy || stale || kill || !budget} onClick={() => preview('EMA')}>预览单次自动执行</button>
              </div>}
              {kill && <p className="text-sell">全局熔断已启用，禁止新开仓。</p>}
            </>}
          </>}
          {plan && <section className="space-y-3 rounded-lg border border-sell/40 bg-sell/5 p-3 leading-5 font-tabular">
            <b className="text-sell">真实资金确认 · {symbol} · {plan.action === 'CLOSE' ? '全部市价平' : '开'}{labels[plan.direction]}</b>
            {plan.action === 'OPEN' && <p>名义预算 {plan.budget} U · {plan.leverage}× · 止损 {plan.stopPct}% · 止盈 {plan.takePct}%</p>}
            {plan.order ? <p>{plan.order.quantity} 张 · {plan.order.price ? 'IOC 限价 ' + plan.order.price + ' · 止损 ' + plan.order.stopLoss + ' · 止盈 ' + plan.order.takeProfit : '市价平仓，包含同方向其他来源的持仓，请核对剩余保护单。'}</p> :
              <p>未来 {plan.hours} 小时内 EMA {rule?.fast}/{rule?.slow} · {rule?.interval} 收盘上穿开多、下穿开空。按触发时报价计算张数，仅委托一次。须保持窗口打开，不执行画布其他条件。</p>}
            <label className="block">请在 30 秒内输入 <b>TOOBIT {symbol}</b><input className={input} value={confirm} disabled={busy} autoComplete="off" onChange={e => setConfirm(e.target.value)} /></label>
            <div className="flex justify-end gap-2">
              <button className={button} disabled={busy} onClick={() => setPlan(undefined)}>返回修改</button>
              <button className={cn(button, 'bg-sell text-sell-foreground hover:bg-sell/90')} disabled={busy || confirm !== 'TOOBIT ' + symbol || (kill && plan.action === 'OPEN')} onClick={() => submit(plan)}>{plan.direction === 'EMA' ? '授权一次实盘开仓' : '确认发送实盘订单'}</button>
            </div>
          </section>}
        </div>
        {(error || busy) && <div role="alert" className="border-t border-border px-5 py-3 text-warning">{busy ? '正在核对 Toobit，请勿重复操作…' : error}</div>}
      </div>
    </div>, document.body
  );
}
