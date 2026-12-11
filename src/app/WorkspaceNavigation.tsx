import type { MouseEvent } from 'react';
import { BrainCircuit, ChartNoAxesCombined, FlaskConical, Newspaper, Sparkles } from 'lucide-react';
import { type AppPage, useLayoutStore } from '@/shared/layout/layoutStore';
import { cn } from '@/shared/lib/cn';

const PAGE_GROUPS = [
  [
    { page: 'terminal', label: '交易', Icon: ChartNoAxesCombined },
    { page: 'news', label: '资讯', Icon: Newspaper },
  ],
  [
    { page: 'backtest', label: '回测', Icon: FlaskConical },
    { page: 'brain', label: '大脑', Icon: BrainCircuit },
    { page: 'lab', label: '蜂鸟', Icon: Sparkles },
  ],
] as const;

function linkClass(active: boolean) {
  return cn(
    'relative flex min-h-13 flex-col items-center justify-center gap-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    active
      ? 'bg-secondary text-foreground before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:rounded-full before:bg-buy'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
  );
}

export function WorkspaceNavigation() {
  const activePage = useLayoutStore((s) => s.activePage);
  const setActivePage = useLayoutStore((s) => s.setActivePage);

  function navigate(event: MouseEvent<HTMLAnchorElement>, page: AppPage) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setActivePage(page);
  }

  return (
    <nav aria-label="工作台导航" className="w-14 min-h-0 overflow-y-auto border-r border-border bg-card px-1 py-2">
      {PAGE_GROUPS.map((pages, index) => (
        <div key={pages[0].page} className={cn('flex flex-col gap-1', index > 0 && 'mt-2 border-t border-border pt-2')}>
          {pages.map(({ page, label, Icon }) => (
            <a
              key={page}
              href={`?page=${page}`}
              onClick={(event) => navigate(event, page)}
              aria-current={activePage === page ? 'page' : undefined}
              className={linkClass(activePage === page)}
            >
              <Icon className="size-[18px]" aria-hidden="true" />
              {label}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}
