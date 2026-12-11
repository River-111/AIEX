import { useMemo, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { listItemVariants, springGentle } from '@/shared/motion/presets';
import { getDisplayTitle, type NewsCategory, useNewsStore } from '@/shared/news-feed/newsStore';

function formatRelativeCn(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

export function HeadlineFeedSection({
  onSelected,
  roomy = false,
  animated = false,
}: {
  onSelected?: () => void;
  roomy?: boolean;
  animated?: boolean;
}) {
  const items = useNewsStore((s) => s.items);
  const selectedNewsId = useNewsStore((s) => s.selectedNewsId);
  const language = useNewsStore((s) => s.language);
  const translating = useNewsStore((s) => s.translating);
  const translatingNewsIds = useNewsStore((s) => s.translatingNewsIds);
  const reducedMotion = useReducedMotion();
  const animateRows = animated && !reducedMotion;
  const loading = useNewsStore((s) => s.newsLoading);
  const error = useNewsStore((s) => s.newsError);
  const selectNews = useNewsStore((s) => s.selectNews);
  const fetchRealNews = useNewsStore((s) => s.fetchRealNews);
  const [category, setCategory] = useState<NewsCategory>('ALL');
  const [minImportance, setMinImportance] = useState(0);
  const [showDetails, setShowDetails] = useState(false);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (item.id.startsWith('cal-focus-') || item.id.startsWith('sig-')) return false;
      if (category !== 'ALL' && item.category !== category) return false;
      if (item.importance < minImportance) return false;
      return true;
    });
  }, [items, category, minImportance]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* 分类胶囊 + 详情开关 + 刷新 + 重要性滑块 */}
      <div className={cn('space-y-2 border-b border-border px-2.5 py-2', roomy && 'px-4')}>
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'ALL', label: '全部' },
                { id: 'CRYPTO', label: '加密货币' },
                { id: 'MACRO', label: '金融宏观' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                aria-pressed={category === cat.id}
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  category === cat.id
                    ? 'bg-foreground text-background'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              aria-pressed={showDetails}
              title={showDetails ? '收起波动与来源详情' : '展开波动、来源与时间详情'}
              className={cn(
                'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                showDetails
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              )}
            >
              详情
            </button>
            <button
              type="button"
              onClick={() => void fetchRealNews()}
              disabled={loading}
              aria-label="刷新快讯"
              title="刷新真实快讯流"
              className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
            >
              <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
          <span className="shrink-0">重要性</span>
          <input
            type="range"
            min={0}
            max={90}
            step={5}
            value={minImportance}
            aria-label="快讯最低重要性"
            onChange={(e) => setMinImportance(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-secondary accent-foreground"
          />
          <span className="w-7 text-right font-tabular text-foreground/80">{minImportance}%</span>
          {!animated && translating && language === 'zh' && (
            <span className="shrink-0 text-[9px] text-buy animate-pulse">译文中...</span>
          )}
        </div>
      </div>

      {/* 高密度纯标题列表 */}
      <motion.div layoutScroll={animateRows} className="flex-1 overflow-y-auto divide-y divide-border">
        {loading && filtered.length === 0 ? (
          <div className="py-10 text-center text-[11px] text-muted-foreground/80">
            正在拉取实时加密与财经新闻...
          </div>
        ) : error && filtered.length === 0 ? (
          <div className="p-4 text-center text-[11px] text-sell/90">{error}</div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-[11px] text-muted-foreground/80">
            暂无匹配该筛选条件的新闻，可适当调低重要性滑块
          </div>
        ) : (
          filtered.map((item) => {
            const isSelected = item.id === selectedNewsId;
            const pendingTitle = animated && language === 'zh' && !item.titleZh && translatingNewsIds.has(item.id);
            const title = getDisplayTitle(item, language);
            return (
              <motion.div
                key={item.id}
                layout={animateRows ? 'position' : false}
                variants={animateRows ? listItemVariants : undefined}
                initial={animateRows ? 'initial' : false}
                animate={animateRows ? 'animate' : undefined}
                transition={{ layout: springGentle }}
                onClick={() => {
                  selectNews(item.id);
                  onSelected?.();
                }}
                className={cn(
                  'group relative px-3 py-2.5 transition-colors cursor-pointer',
                  isSelected ? 'bg-buy/10' : 'hover:bg-muted/70',
                  roomy && 'px-4 py-3'
                )}
              >
                {/* 左侧选中/高重要度指示细条 */}
                {isSelected && (
                  <span className="absolute inset-y-0 left-0 w-0.5 bg-buy" />
                )}

                <button
                  type="button"
                  aria-pressed={isSelected}
                  title="设为交易台 AI 的研判焦点"
                  className={cn('block w-full cursor-pointer break-words text-left text-[12.5px] font-medium leading-snug text-foreground', roomy && 'text-sm')}
                >
                  {animated ? (
                    <motion.span
                      key={title}
                      initial={animateRows && title !== item.title ? { opacity: 0.65 } : false}
                      animate={pendingTitle && animateRows ? { opacity: [1, 0.68, 1] } : { opacity: 1 }}
                      transition={pendingTitle && animateRows
                        ? { duration: 1.55, repeat: Infinity, ease: 'easeInOut' }
                        : { duration: animateRows ? 0.24 : 0 }}
                      className={pendingTitle ? 'text-ai' : undefined}
                    >
                      {title}
                    </motion.span>
                  ) : title}
                </button>

                {/* 详情模式展开：底部左侧显示波动，右侧显示来源、时间与原文入口 */}
                {showDetails && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] font-tabular">
                    <div
                      title={
                        item.aiScored
                          ? item.impactBreakdown
                          : `本地规则拆解：${item.impactBreakdown}`
                      }
                      className="flex items-center gap-1.5"
                    >
                      {item.sentiment !== 'NEUTRAL' && (
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            item.sentiment === 'BULLISH' ? 'bg-buy' : 'bg-sell'
                          )}
                        />
                      )}
                      <span
                        className={cn(
                          'font-semibold',
                          item.volatilityTier === 'EXTREME'
                            ? 'text-sell'
                            : item.volatilityTier === 'HIGH'
                              ? 'text-warning'
                              : item.volatilityTier === 'MODERATE'
                                ? 'text-buy'
                                : 'text-muted-foreground/80'
                        )}
                      >
                        {item.importance}
                      </span>
                      <span
                        className={cn(
                          'rounded px-1 py-px text-[9.5px]',
                          item.volatilityTier === 'EXTREME'
                            ? 'bg-sell/15 text-sell'
                            : item.volatilityTier === 'HIGH'
                              ? 'bg-warning/15 text-warning'
                              : item.volatilityTier === 'MODERATE'
                                ? 'bg-buy/10 text-buy/90'
                                : 'bg-secondary/80 text-muted-foreground/80'
                        )}
                      >
                        {item.volatilityTier === 'EXTREME'
                          ? '剧烈波动'
                          : item.volatilityTier === 'HIGH'
                            ? '较高波动'
                            : item.volatilityTier === 'MODERATE'
                              ? '温和波动'
                              : '常规'}
                      </span>
                    </div>

                    <div className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-muted-foreground/75">
                      <span className="font-medium text-muted-foreground">{item.source}</span>
                      <span>·</span>
                      <span>{formatRelativeCn(item.publishedAt)}</span>
                      {item.link && (
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(event) => event.stopPropagation()}
                          title="查看原文"
                          aria-label="查看原文"
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>
            );
          })
        )}
      </motion.div>
    </div>
  );
}

