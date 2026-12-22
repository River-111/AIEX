import { useState } from 'react';
import { Copy, MessageSquare, Sparkles, TrendingUp } from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { HUB_TEMPLATES } from '@/shared/ai-pro/strategyCompiler';
import type { StrategyCategory } from '@/shared/ai-pro/types';
import { cn } from '@/shared/lib/cn';

const CATEGORY_TABS: Array<{ id: 'ALL' | StrategyCategory; label: string }> = [
  { id: 'ALL', label: '全部热门策略' },
  { id: 'TRADING', label: '交易策略' },
  { id: 'OPPORTUNITY', label: '机会发现' },
  { id: 'INSIGHT', label: '市场洞察' },
];

export function StrategyHubView({ onOpenStudio }: { onOpenStudio: () => void }) {
  const cloneFromHub = useAiProStore((s) => s.cloneFromHub);
  const [cat, setCat] = useState<'ALL' | StrategyCategory>('ALL');

  const items = cat === 'ALL' ? HUB_TEMPLATES : HUB_TEMPLATES.filter((t) => t.category === cat);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="h-4 w-4 text-foreground" />
            策略广场
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            选择模板后可在画布中编辑独立副本。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-0.5">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setCat(t.id)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                cat === t.id
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3.5 @[640px]/studio:grid-cols-2 @[975px]/studio:grid-cols-3">
        {items.map((tpl) => (
          <article
            key={tpl.id}
            className="flex flex-col justify-between rounded-xl border border-border bg-card p-4 hover:border-ring transition-colors"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-secondary px-2 py-0.5 text-[10px] font-medium text-foreground">
                  {tpl.tag}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground font-tabular">
                  {tpl.symbol} · {tpl.interval}
                </span>
              </div>

              <h3 className="mt-2.5 text-sm font-semibold text-foreground">{tpl.name}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{tpl.summary}</p>

              {tpl.category === 'TRADING' || tpl.category === 'OPPORTUNITY' ? (
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-muted/60 p-2.5 font-tabular">
                  <div>
                    <div className="text-[10px] text-muted-foreground">示例收益 · 90 日</div>
                    <div className="text-sm font-bold text-buy">
                      +{tpl.backtestPreview.return90dPct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">示例胜率</div>
                    <div className="text-sm font-semibold text-foreground">
                      {tpl.backtestPreview.winRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">示例回撤</div>
                    <div className="text-sm font-semibold text-sell">
                      -{tpl.backtestPreview.maxDrawdownPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[11px] text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5 text-foreground" />
                  定时推送分析简报 · 仅研判无交易权限
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => {
                  cloneFromHub(tpl, 'CUSTOMIZE');
                  onOpenStudio();
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5 text-foreground" />
                了解 / 调整
              </button>
              <button
                type="button"
                onClick={() => {
                  cloneFromHub(tpl, 'COPY');
                  onOpenStudio();
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                使用此策略
              </button>
            </div>
          </article>
        ))}
      </div>

      <p className="text-center text-[11px] text-muted-foreground">
        模板数据为示例，可在历史回测中验证当前参数。
      </p>
    </div>
  );
}
