import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownUp, X } from 'lucide-react';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { formatUsd } from '@/shared/lib/cn';

export function AccountDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}
      className="m-auto w-[min(410px,94vw)] rounded-2xl border border-border bg-popover p-5 text-xs text-foreground shadow-2xl backdrop:bg-background/75">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-base font-semibold">{title}</h2>
        <button type="button" aria-label="关闭" className="rounded-md p-1.5 hover:bg-secondary" onClick={close}><X size={16} /></button>
      </div>
      {children}
    </dialog>
  );
}

export function TransferModal({ target, close }: { target: string; close: () => void }) {
  const main = usePaperStore(s => s.mainBalance);
  const ai = usePaperStore(s => s.availableBalance);
  const subs = usePaperStore(s => s.subAccounts);
  const [from, setFrom] = useState(target === 'AI' ? 'MAIN' : 'AI');
  const [to, setTo] = useState(target);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const accounts = [
    { id: 'MAIN', name: '主账户', balanceUsd: main },
    { id: 'AI', name: 'AI 交易账户', balanceUsd: ai },
    ...subs,
  ];
  const source = accounts.find(a => a.id === from)!;
  const destination = accounts.find(a => a.id === to)!;
  const isSub = (id: string) => id !== 'MAIN' && id !== 'AI';
  function change(nextFrom: string, nextTo: string) {
    setFrom(nextFrom);
    setTo(nextTo);
    setAmount('');
    setError('');
  }
  function submit() {
    const paper = usePaperStore.getState();
    const value = Number(amount);
    const result = isSub(to)
      ? paper.transferSubFunds(from === 'MAIN' ? 'MAIN_TO_SUB' : 'AI_TO_SUB', to, value)
      : isSub(from)
        ? paper.transferSubFunds(to === 'MAIN' ? 'SUB_TO_MAIN' : 'SUB_TO_AI', from, value)
        : paper.transferFunds(from === 'MAIN' ? 'MAIN_TO_AI' : 'AI_TO_MAIN', value);
    if (result.ok) close();
    else setError(result.error ?? '划转失败');
  }
  function picker(out: boolean) {
    const account = out ? source : destination;
    const other = out ? to : from;
    return (
      <label className="block rounded-xl border border-border bg-card px-3.5 py-3">
        <span className="flex justify-between gap-2 text-muted-foreground">
          <span>{out ? '转出' : '转入'}</span>
          <span className="font-tabular">可用 {formatUsd(account.balanceUsd)} USDT</span>
        </span>
        <select value={account.id} aria-label={out ? '转出账户' : '转入账户'}
          onChange={e => out ? change(e.target.value, to) : change(from, e.target.value)}
          className="mt-2 w-full bg-card text-sm font-medium">
          {accounts.filter(a => a.id !== other && !(isSub(other) && isSub(a.id))).map(a =>
            <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
    );
  }
  return (
    <AccountDialog title="资金划转" close={close}>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="relative grid gap-2">
          {picker(true)}
          <button type="button" aria-label="切换划转方向" onClick={() => change(to, from)}
            className="absolute left-1/2 top-1/2 -translate-1/2 rounded-full border border-border bg-secondary p-2 hover:bg-accent">
            <ArrowDownUp size={14} />
          </button>
          {picker(false)}
        </div>
        <div className="mb-2 mt-5 flex justify-between">
          <label htmlFor="transfer-amount">划转金额 (USDT)</label>
          <button type="button" onClick={() => setAmount((Math.floor(source.balanceUsd * 100 + 1e-7) / 100).toFixed(2))}
            className="text-muted-foreground hover:text-foreground">全部可划转</button>
        </div>
        <input id="transfer-amount" type="number" inputMode="decimal" min="0.01" step="0.01" required placeholder="0.00"
          value={amount} onChange={e => { setAmount(e.target.value); setError(''); }}
          className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-base font-tabular focus:border-ring focus:outline-none" />
        {error && <p className="mt-2 text-sell" role="alert">{error}</p>}
        <button className="mt-5 w-full rounded-lg bg-primary py-2.5 font-semibold text-primary-foreground hover:opacity-90">确认划转</button>
      </form>
    </AccountDialog>
  );
}
