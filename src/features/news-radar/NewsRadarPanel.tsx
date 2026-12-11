import { useEffect, useState } from 'react';
import { Calendar, Maximize2, Minimize2, Newspaper, Users } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { EconomicCalendarSection } from './EconomicCalendarSection';
import { HeadlineFeedSection } from './HeadlineFeedSection';
import { NewsLanguageSwitch } from './NewsLanguageSwitch';
import { SmartMoneySection } from './SmartMoneySection';

export function NewsRadarPanel() {
  const fetchSmartMoney = useSmartMoneyStore((s) => s.fetchSmartMoney);

  const [activeTab, setActiveTab] = useState<'news' | 'calendar' | 'smartmoney'>('news');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    void fetchSmartMoney();
    const timer = setInterval(() => void fetchSmartMoney(), 60_000);
    return () => clearInterval(timer);
  }, [fetchSmartMoney]);

  return (
    <>
      {/* 嵌入交易台左侧的紧凑面板 */}
      <section className="flex h-full flex-col rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-2.5 py-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('news')}
              className={cn(
                'flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                activeTab === 'news'
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Newspaper className="h-3 w-3 text-buy" />
              <span>快讯</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calendar')}
              className={cn(
                'flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                activeTab === 'calendar'
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Calendar className="h-3 w-3 text-buy" />
              <span>日历</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('smartmoney')}
              className={cn(
                'flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                activeTab === 'smartmoney'
                  ? 'bg-secondary text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Users className="h-3 w-3 text-ai" />
              <span>聪明钱</span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            <NewsLanguageSwitch />
            <button
              type="button"
              onClick={() => setExpanded(true)}
              title="展开双栏全览（左快讯 + 右经济日历）"
              className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          {activeTab === 'news' ? (
            <HeadlineFeedSection animated />
          ) : activeTab === 'calendar' ? (
            <EconomicCalendarSection />
          ) : (
            <SmartMoneySection />
          )}
        </div>
      </section>

      {/* 一键展开：Watcher.Guru 同款「左实时快讯 + 右经济日历」全览终端 */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setExpanded(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-[82vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-input bg-background shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-2.5 bg-card">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span className="h-2 w-2 rounded-full bg-buy" />
                  <span>实时快讯与全球经济日历终端（点击任意条目同步至右侧 AI 推演）</span>
                </div>
                <div className="flex items-center gap-2">
                  <NewsLanguageSwitch />
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-xs text-foreground/80 hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    <span>收起</span>
                  </button>
                </div>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border md:grid-cols-12 md:divide-x md:divide-y-0">
                <div className="min-h-0 md:col-span-8">
                  <HeadlineFeedSection animated onSelected={() => setExpanded(false)} />
                </div>
                <div className="min-h-0 md:col-span-4 bg-muted">
                  <EconomicCalendarSection onSelected={() => setExpanded(false)} />
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
