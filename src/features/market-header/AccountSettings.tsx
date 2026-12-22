import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { usePaperStore } from '@/shared/paper-engine/paperStore';

export function AccountSettings() {
  const resetDemoAccount = usePaperStore((state) => state.resetDemoAccount);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">账户</h3>
      <div className="space-y-3 rounded-lg border border-border bg-card p-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          重置会恢复主账户、AI、现货和股票账户的初始余额，清零子账户，并清空持仓、委托、成交、划转及策略部署记录。
        </p>
        {confirmReset ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="cursor-pointer rounded-md bg-secondary px-3 py-1.5 text-xs text-foreground hover:bg-accent"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                resetDemoAccount();
                setConfirmReset(false);
                setResetDone(true);
              }}
              className="cursor-pointer rounded-md bg-sell/15 px-3 py-1.5 text-xs font-medium text-sell hover:bg-sell/25"
            >
              确认重置模拟账户
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setResetDone(false);
              setConfirmReset(true);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            重置模拟账户
          </button>
        )}
        {resetDone && <p role="status" className="text-xs text-buy">模拟账户已重置</p>}
      </div>
    </section>
  );
}
