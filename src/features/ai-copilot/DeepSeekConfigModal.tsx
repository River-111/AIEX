import { useEffect, useState } from 'react';
import { BrainCircuit, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, X, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import {
  type DeepSeekModel,
  testDeepSeekConnection,
  useDeepSeekStore,
} from '@/shared/llm/deepseekStore';
import { springSnappy } from '@/shared/motion/presets';
import { useNewsStore } from '@/shared/news-feed/newsStore';

export function DeepSeekConfigModal({ onSaved }: { onSaved?: () => void }) {
  const apiKey = useDeepSeekStore((s) => s.apiKey);
  const model = useDeepSeekStore((s) => s.model);
  const enabled = useDeepSeekStore((s) => s.enabled);
  const status = useDeepSeekStore((s) => s.status);
  const lastLatencyMs = useDeepSeekStore((s) => s.lastLatencyMs);
  const lastError = useDeepSeekStore((s) => s.lastError);
  const setApiKey = useDeepSeekStore((s) => s.setApiKey);
  const setModel = useDeepSeekStore((s) => s.setModel);
  const setEnabled = useDeepSeekStore((s) => s.setEnabled);
  const clearKey = useDeepSeekStore((s) => s.clearKey);

  const [open, setOpen] = useState(false);
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftModel, setDraftModel] = useState<DeepSeekModel>(model);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (open) {
      setDraftKey(apiKey);
      setDraftModel(model);
      setTestResult(null);
    }
  }, [open, apiKey, model]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const isActive = enabled && apiKey.trim().length > 0;

  const handleTest = async () => {
    const key = draftKey.trim();
    if (!key) {
      setTestResult({ ok: false, msg: '请先输入 DeepSeek API Key (sk-...)' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    const res = await testDeepSeekConnection(key, draftModel);
    setTesting(false);
    if (res.ok) {
      setTestResult({ ok: true, msg: `连通成功 · 响应耗时 ${res.latencyMs}ms` });
    } else {
      setTestResult({ ok: false, msg: res.error ?? '连接失败' });
    }
  };

  const handleSave = () => {
    setApiKey(draftKey);
    setModel(draftModel);
    if (draftKey.trim()) {
      setEnabled(true);
      if (useNewsStore.getState().language === 'zh') {
        void useNewsStore.getState().translateVisibleToZh();
      }
    }
    setOpen(false);
    onSaved?.();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={
          isActive
            ? `DeepSeek (${model}) 已接管语义研判${lastLatencyMs ? ` · 上次耗时 ${lastLatencyMs}ms` : ''}`
            : '点击填入 DeepSeek API Key，启用真实大模型语义决策'
        }
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 transition-colors cursor-pointer',
          status === 'error'
            ? 'bg-sell/15 text-sell ring-sell/40'
            : isActive
              ? 'bg-ai/20 text-ai ring-ai/45 hover:bg-ai/30'
              : 'bg-muted text-muted-foreground ring-border hover:text-foreground'
        )}
      >
        {status === 'calling' ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <BrainCircuit className="h-3 w-3" />
        )}
        <span>{isActive ? 'DeepSeek' : '接入 DeepSeek'}</span>
      </button>

      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div onClick={() => setOpen(false)} className="fixed inset-0" />

            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="接入 DeepSeek 大模型"
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={springSnappy}
              className="relative z-10 w-full max-w-[430px] overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <BrainCircuit className="h-4 w-4 text-ai" />
                    <span>DeepSeek 大模型接入</span>
                  </h2>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Key 仅保存在本地浏览器，负责新闻与聪明钱语义研判；仓位与止损由风控代码锁死
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4 p-4">
                {/* API Key 输入 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="flex items-center gap-1 font-medium text-foreground">
                      <KeyRound className="h-3.5 w-3.5 text-ai" />
                      DeepSeek API Key
                    </label>
                    {apiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          clearKey();
                          setDraftKey('');
                          setTestResult(null);
                        }}
                        className="text-[11px] text-sell hover:underline cursor-pointer"
                      >
                        清除本地 Key
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={draftKey}
                      onChange={(e) => setDraftKey(e.target.value)}
                      placeholder="sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                      className="w-full rounded-lg border border-input bg-muted/80 py-2 pr-9 pl-3 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-ai focus:outline-none font-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {/* 模型选择 */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground">推理模型</div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: 'deepseek-chat',
                          name: 'deepseek-chat (V3)',
                          desc: '响应快（约 1 秒），适合实时交易',
                        },
                        {
                          id: 'deepseek-reasoner',
                          name: 'deepseek-reasoner (R1)',
                          desc: '深度推理，耗时较长但逻辑更严密',
                        },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDraftModel(m.id)}
                        className={cn(
                          'rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
                          draftModel === m.id
                            ? 'border-ai/60 bg-ai/10 ring-1 ring-ai/30'
                            : 'border-border bg-card/70 hover:bg-secondary/50'
                        )}
                      >
                        <div className="text-[11px] font-semibold text-foreground">{m.name}</div>
                        <div className="mt-0.5 text-[10px] text-muted-foreground">{m.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 启用开关 */}
                {apiKey && (
                  <label className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs cursor-pointer">
                    <span className="text-foreground/90">启用 DeepSeek 接管决策与自动交易</span>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                      className="accent-ai"
                    />
                  </label>
                )}

                {/* 连通测试或最近报错反馈 */}
                {(testResult || lastError) && (
                  <div
                    className={cn(
                      'flex items-start gap-2 rounded-lg px-3 py-2 text-[11px]',
                      testResult?.ok
                        ? 'bg-buy/10 text-buy ring-1 ring-buy/30'
                        : 'bg-sell/10 text-sell ring-1 ring-sell/30'
                    )}
                  >
                    {testResult?.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="break-all">{testResult?.msg ?? lastError}</span>
                  </div>
                )}

                {/* 底部按钮 */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleTest()}
                    disabled={testing}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-medium text-foreground hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>测试连通</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="flex-1 rounded-lg bg-ai py-2 text-xs font-semibold text-ai-foreground hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    保存并启用 DeepSeek
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
