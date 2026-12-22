import { useDialogDrag } from '@/shared/ui/useDialogDrag';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownUp, ArrowRight, Bot, Wallet, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn, formatUsd } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import { type TransferDirection, transferLabel, usePaperStore } from '@/shared/paper-engine/paperStore';

const QUICK_PCTS = [0.25, 0.5, 0.75, 1];
const QUICK_AMOUNTS = [1_000, 10_000, 50_000];

export function AccountTransferModal({
  open,
  onClose,
  aiTotalEquity,
}: {
  open: boolean;
  onClose: () => void;
  aiTotalEquity: number;
}) {
  const mainBalance = usePaperStore((s) => s.mainBalance);
  const availableBalance = usePaperStore((s) => s.availableBalance);
  const transfers = usePaperStore((s) => s.transfers);
  const transferFunds = usePaperStore((s) => s.transferFunds);

  const dragHandle = useDialogDrag();
  const [direction, setDirection] = useState<TransferDirection>('MAIN_TO_AI');
  const [amountInput, setAmountInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) {
      setErrorMsg('');
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const isMainToAi = direction === 'MAIN_TO_AI';
  const maxTransferable = isMainToAi ? mainBalance : availableBalance;
  const parsedAmount = Number.parseFloat(amountInput);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;

  const previewMain = isMainToAi ? mainBalance - validAmount : mainBalance + validAmount;
  const previewAiAvail = isMainToAi
    ? availableBalance + validAmount
    : availableBalance - validAmount;

  const handleToggleDirection = () => {
    setDirection((d) => (d === 'MAIN_TO_AI' ? 'AI_TO_MAIN' : 'MAIN_TO_AI'));
    setAmountInput('');
    setErrorMsg('');
  };

  const handleSetPct = (pct: number) => {
    const val = Math.floor(maxTransferable * pct * 100 + 1e-7) / 100;
    setAmountInput(val > 0 ? String(val) : '');
    setErrorMsg('');
  };

  const handleSubmit = () => {
    const res = transferFunds(direction, parsedAmount);
    if (!res.ok) {
      setErrorMsg(res.error ?? '划转失败');
      return;
    }
    setAmountInput('');
    setErrorMsg('');
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            data-draggable-dialog
            transition={springSnappy}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground"
          >
            {/* 头部 */}
            <div {...dragHandle} className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">账户资金划转</h2>
                <p className="text-[11px] text-muted-foreground">
                  交易与 AI 自动托管统一使用「AI 交易账户」资金，划转即时免手续费
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭资金划转"
                className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-4">
              {/* 从 → 到 账户卡片 */}
              <div className="relative space-y-2">
                <div className="rounded-lg border border-border bg-muted/60 p-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>从（转出）</span>
                    <span className="font-tabular">
                      可用 {formatUsd(maxTransferable)} USDT
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    {isMainToAi ? (
                      <>
                        <Wallet className="h-4 w-4 text-warning" />
                        <span>主账户（资金账户）</span>
                      </>
                    ) : (
                      <>
                        <Bot className="h-4 w-4 text-ai" />
                        <span>AI 交易账户</span>
                      </>
                    )}
                  </div>
                </div>

                {/* 中间方向翻转按钮 */}
                <div className="absolute top-1/2 right-4 z-10 -translate-y-1/2">
                  <button
                    type="button"
                    onClick={handleToggleDirection}
                    title="切换划转方向"
                    aria-label="切换划转方向"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-md transition-colors hover:border-ai/60 hover:text-ai cursor-pointer"
                  >
                    <ArrowDownUp className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="rounded-lg border border-border bg-muted/60 p-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>到（转入）</span>
                    <span className="font-tabular">
                      {isMainToAi
                        ? `当前权益 ${formatUsd(aiTotalEquity)} USDT`
                        : `当前余额 ${formatUsd(mainBalance)} USDT`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    {isMainToAi ? (
                      <>
                        <Bot className="h-4 w-4 text-ai" />
                        <span>AI 交易账户</span>
                        <span className="rounded bg-buy/15 px-1.5 py-px text-[10px] font-medium text-buy">
                          当前交易账户
                        </span>
                      </>
                    ) : (
                      <>
                        <Wallet className="h-4 w-4 text-warning" />
                        <span>主账户（资金账户）</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* 金额输入 + 快捷按钮 */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-muted-foreground">划转金额 (USDT)</span>
                  <button
                    type="button"
                    onClick={() => handleSetPct(1)}
                    className="font-medium text-ai hover:underline cursor-pointer font-tabular"
                  >
                    最大 {formatUsd(maxTransferable)} U
                  </button>
                </div>
                <div className="flex items-center rounded-lg bg-background/80 ring-1 ring-border focus-within:ring-ring">
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setErrorMsg('');
                    }}
                    placeholder="输入划转金额..."
                    className="w-full bg-transparent px-3 py-2 text-sm text-foreground font-tabular focus:outline-none"
                  />
                  <span className="pr-3 text-xs font-medium text-muted-foreground">USDT</span>
                </div>

                {/* 快捷比例 & 常用金额 */}
                <div className="mt-2 flex items-center justify-between gap-1.5">
                  <div className="flex flex-1 gap-1">
                    {QUICK_PCTS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleSetPct(pct)}
                        className="flex-1 rounded bg-muted py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer font-tabular"
                      >
                        {pct === 1 ? '全部' : `${pct * 100}%`}
                      </button>
                    ))}
                  </div>
                  <div className="h-3.5 w-px bg-border" />
                  <div className="flex gap-1">
                    {QUICK_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setAmountInput(String(Math.min(amt, maxTransferable)));
                          setErrorMsg('');
                        }}
                        className="rounded bg-muted px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer font-tabular"
                      >
                        {amt >= 10_000 ? `${amt / 1000}K` : amt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 划转后预览 */}
              {validAmount > 0 && validAmount <= maxTransferable && (
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11px] font-tabular">
                  <div>
                    <div className="text-[10px] text-muted-foreground">划转后主账户</div>
                    <div className="font-semibold text-foreground">{formatUsd(previewMain)} U</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">划转后 AI 可用</div>
                    <div className="font-semibold text-buy">{formatUsd(previewAiAvail)} U</div>
                  </div>
                </div>
              )}

              {errorMsg && <p className="text-xs text-sell">{errorMsg}</p>}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={validAmount <= 0 || validAmount > maxTransferable}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <span>
                  确认划转
                  {validAmount > 0 ? ` ${formatUsd(validAmount)} USDT` : ''}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>

              {/* 最近划转记录 */}
              {transfers.length > 0 && (
                <div className="border-t border-border pt-3">
                  <div className="mb-1.5 text-[10px] font-medium text-muted-foreground">
                    最近划转记录
                  </div>
                  <div className="max-h-28 space-y-1 overflow-y-auto pr-0.5 text-[11px] font-tabular">
                    {transfers.slice(0, 6).map((trf) => {
                      const incoming = trf.direction.startsWith('MAIN_');
                      const outgoing = trf.direction.endsWith('_MAIN');
                      return (
                        <div
                          key={trf.id}
                          className="flex items-center justify-between rounded bg-muted/40 px-2 py-1"
                        >
                          <span className="text-muted-foreground">
                            {transferLabel(trf)}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className={cn('font-semibold', incoming ? 'text-buy' : outgoing ? 'text-sell' : 'text-foreground')}>
                              {incoming ? '+' : outgoing ? '-' : ''}
                              {formatUsd(trf.amount)} U
                            </span>
                            <span className="text-[10px] text-muted-foreground/75">
                              {new Date(trf.timestamp).toLocaleTimeString('zh-CN', {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
