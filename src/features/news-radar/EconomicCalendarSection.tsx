import { useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { type EconomicEvent, getDisplayTitle, useNewsStore } from '@/shared/news-feed/newsStore';

const IMPACT_LABELS: Record<EconomicEvent['impact'], string> = {
  High: '高',
  Medium: '中',
  Low: '低',
  Holiday: '假日',
};

const DAY_FORMAT = new Intl.DateTimeFormat('zh-CN', { weekday: 'long', month: 'long', day: 'numeric' });
const CLOCK_FORMAT = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const TABLE_COLUMNS = '@min-[31rem]:grid-cols-[3.25rem_minmax(0,1fr)_2.75rem_3.75rem_3.75rem]';
const COUNTRY_FILTER_CLASS = 'cursor-pointer rounded-md border border-border bg-muted px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground aria-pressed:border-buy/30 aria-pressed:bg-buy/10 aria-pressed:text-buy';

function formatCnClock(ts: number): string {
  const d = new Date(ts);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  if (h < 6) return `凌晨${h === 0 ? 12 : h}:${m}`;
  if (h < 12) return `上午${h}:${m}`;
  if (h === 12) return `中午12:${m}`;
  if (h < 18) return `下午${h - 12}:${m}`;
  return `晚上${h - 12}:${m}`;
}

export function EconomicCalendarSection({
  detailed = false,
  onSelected,
}: {
  detailed?: boolean;
  onSelected?: () => void;
}) {
  const events = useNewsStore((s) => s.calendarEvents);
  const language = useNewsStore((s) => s.language);
  const loading = useNewsStore((s) => s.calendarLoading);
  const error = useNewsStore((s) => s.calendarError);
  const selectedNewsId = useNewsStore((s) => s.selectedNewsId);
  const selectCalendarEventForAi = useNewsStore((s) => s.selectCalendarEventForAi);
  const fetchRealCalendar = useNewsStore((s) => s.fetchRealCalendar);

  const [minImportance, setMinImportance] = useState(55);
  const [countryCodes, setCountryCodes] = useState<string[]>([]);
  const [impact, setImpact] = useState('all');
  const eventListRef = useRef<HTMLDivElement>(null);

  const countryOptions = useMemo(
    () => Array.from(new Map(events.map((event) => [event.countryCode, event.countryLabel])).entries())
      .sort(([, left], [, right]) => left.localeCompare(right, 'zh-CN')),
    [events]
  );
  const activeCountries = countryCodes.filter((code) => countryOptions.some(([option]) => option === code));
  const grouped = new Map<string, EconomicEvent[]>();
  for (const event of events) {
    if (detailed) {
      if (activeCountries.length > 0 && !activeCountries.includes(event.countryCode)) continue;
      if (impact !== 'all' && impact !== event.impact) continue;
    } else if (event.importance < minImportance) {
      continue;
    }

    const dateKey = new Date(event.timestamp).toDateString();
    const group = grouped.get(dateKey);
    if (group) group.push(event);
    else grouped.set(dateKey, [event]);
  }

  const refreshButton = (
    <button
      type="button"
      onClick={() => void fetchRealCalendar()}
      disabled={loading}
      title="刷新本周经济日历"
      aria-label="刷新经济日历"
      className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
    >
      <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" />
    </button>
  );

  return (
    <div className="@container flex h-full min-h-0 flex-col overflow-hidden">
      {detailed ? (
        <div className="space-y-2 border-b border-border px-3 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">本周 · 本地时间</span>
            <div className="flex items-center gap-2">
              <select
                value={impact}
                onChange={(event) => {
                  setImpact(event.target.value);
                  eventListRef.current?.scrollTo({ top: 0 });
                }}
                aria-label="影响等级"
                className="cursor-pointer rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground scheme-dark"
              >
                <option value="all">全部影响</option>
                {Object.entries(IMPACT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{value === 'Holiday' ? label : `${label}影响`}</option>
                ))}
              </select>
              {refreshButton}
            </div>
          </div>

          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-xs text-muted-foreground">国家／地区</legend>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={activeCountries.length === 0}
                onClick={() => {
                  setCountryCodes([]);
                  eventListRef.current?.scrollTo({ top: 0 });
                }}
                className={COUNTRY_FILTER_CLASS}
              >
                全部地区
              </button>
              {countryOptions.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={activeCountries.includes(code)}
                  onClick={() => {
                    setCountryCodes(activeCountries.includes(code)
                      ? activeCountries.filter((current) => current !== code)
                      : [...activeCountries, code]);
                    eventListRef.current?.scrollTo({ top: 0 });
                  }}
                  className={COUNTRY_FILTER_CLASS}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-[10px] text-muted-foreground">
            <span className="shrink-0">重要性</span>
            <input
              type="range"
              min={0}
              max={90}
              step={30}
              value={minImportance}
              onChange={(event) => setMinImportance(Number(event.target.value))}
              aria-label="日历最低重要性"
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-secondary accent-foreground"
            />
            <span className="w-7 text-right font-tabular text-foreground/80">{minImportance}%</span>
            {refreshButton}
          </div>
          <div className="border-b border-buy/20 bg-buy/10 px-3 py-1.5 text-[11px] font-medium text-buy">
            今天 {DAY_FORMAT.format(new Date())}
          </div>
        </>
      )}

      <div ref={eventListRef} className="min-h-0 flex-1 overflow-y-auto">
        {grouped.size > 0 ? (
          <>
            {detailed && (
              <div className={cn('hidden items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground @min-[31rem]:grid', TABLE_COLUMNS)} aria-hidden="true">
                <span>时间</span>
                <span>事件</span>
                <span>影响</span>
                <span className="text-right">预期</span>
                <span className="text-right">前值</span>
              </div>
            )}
            {Array.from(grouped, ([dateKey, list]) => (
              <div key={dateKey}>
                <div className={cn('sticky top-0 z-10 border-b border-border bg-muted px-3 py-1.5 text-[11px] font-semibold text-foreground', detailed && 'px-4 py-2 text-xs')}>
                  {DAY_FORMAT.format(list[0].timestamp)}
                </div>
                <div className="divide-y divide-border">
                  {list.map((event) => {
                    const selected = selectedNewsId === `cal-focus-${event.id}`;
                    return (
                      <button
                        key={event.id}
                        type="button"
                        onClick={() => {
                          selectCalendarEventForAi(event);
                          onSelected?.();
                        }}
                        aria-pressed={selected}
                        title="设为交易台 AI 的研判焦点"
                        className={cn(
                          'relative flex w-full cursor-pointer gap-2.5 px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                          selected ? 'bg-buy/10' : 'hover:bg-muted/75',
                          detailed && 'gap-2 px-4 py-2.5 @min-[31rem]:grid @min-[31rem]:items-center',
                          detailed && TABLE_COLUMNS
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute inset-y-1 left-0 w-0.5 rounded-r',
                            event.impact === 'High' ? 'bg-warning' : event.impact === 'Medium' ? 'bg-buy/60' : 'bg-accent'
                          )}
                        />
                        <time dateTime={event.dateIso} className={cn('w-14 shrink-0 pt-0.5 text-[10px] text-muted-foreground font-tabular', detailed && 'w-10 text-xs')}>
                          {detailed ? CLOCK_FORMAT.format(event.timestamp) : formatCnClock(event.timestamp)}
                        </time>

                        <span className="min-w-0 flex-1">
                          <span className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground font-tabular">
                            <span className="font-medium text-buy">{event.categoryLabel}</span>
                            <span>{event.countryLabel}</span>
                            <span className={cn('inline-flex flex-wrap gap-x-2', detailed && '@min-[31rem]:hidden')}>
                              {detailed && <span>{event.impact === 'Holiday' ? '假日' : `${IMPACT_LABELS[event.impact]}影响`}</span>}
                              {event.forecast && <span>预期 {event.forecast}</span>}
                              {event.previous && <span>前值 {event.previous}</span>}
                            </span>
                          </span>
                          <span className={cn('block text-xs font-medium leading-snug text-foreground', detailed && 'text-[13px]')}>
                            {getDisplayTitle(event, language)}
                          </span>
                        </span>

                        {detailed && (
                          <>
                            <span className={cn('hidden text-xs text-muted-foreground @min-[31rem]:block', event.impact === 'High' && 'text-warning')}>
                              <span className="sr-only">影响 </span>{IMPACT_LABELS[event.impact]}
                            </span>
                            <span className="hidden text-right text-xs break-words text-foreground font-tabular @min-[31rem]:block">
                              <span className="sr-only">预期 </span>{event.forecast || '—'}
                            </span>
                            <span className="hidden text-right text-xs break-words text-muted-foreground font-tabular @min-[31rem]:block">
                              <span className="sr-only">前值 </span>{event.previous || '—'}
                            </span>
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </>
        ) : (
          <div role="status" className={cn('px-4 py-10 text-center text-xs text-muted-foreground', error && 'text-sell')}>
            {loading ? '正在拉取本周全球宏观经济日历...' : error ?? '当前筛选条件下没有日程'}
          </div>
        )}
      </div>
    </div>
  );
}
