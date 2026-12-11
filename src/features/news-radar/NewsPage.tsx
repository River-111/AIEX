import { CalendarDays, Newspaper } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { EconomicCalendarSection } from './EconomicCalendarSection';
import { HeadlineFeedSection } from './HeadlineFeedSection';
import { NewsLanguageSwitch } from './NewsLanguageSwitch';

const PANEL_CLASS = 'flex min-h-80 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card lg:h-auto lg:min-h-0';

export function NewsPage() {
  return (
    <main aria-labelledby="news-page-title" className="mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-3 overflow-y-auto px-3 py-3 sm:gap-4 sm:px-5 sm:py-4 lg:overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-2">
        <h1 id="news-page-title" className="text-lg font-semibold text-foreground">资讯</h1>
        <NewsLanguageSwitch />
      </header>

      <div className="grid gap-3 sm:gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[minmax(0,1fr)]">
        <section aria-labelledby="news-feed-title" className={cn(PANEL_CLASS, 'h-[min(54vh,38rem)]')}>
          <h2 id="news-feed-title" className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
            <Newspaper className="size-4 text-buy" aria-hidden="true" />
            实时快讯
          </h2>
          <div className="min-h-0 flex-1">
            <HeadlineFeedSection roomy />
          </div>
        </section>

        <section aria-labelledby="news-calendar-title" className={cn(PANEL_CLASS, 'h-[min(70vh,38rem)]')}>
          <h2 id="news-calendar-title" className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
            <CalendarDays className="size-4 text-buy" aria-hidden="true" />
            经济日历
          </h2>
          <div className="min-h-0 flex-1">
            <EconomicCalendarSection detailed />
          </div>
        </section>
      </div>
    </main>
  );
}
