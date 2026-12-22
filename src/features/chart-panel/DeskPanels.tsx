import { PanelSkeleton } from '@/shared/ui/PanelSkeleton';
import { PanelHeaderSlot } from '@/shared/ui/panelHeaderSlot';
import { AnimatePresence, motion, useReducedMotion, MotionConfig } from 'motion/react';
import { Suspense, useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import { WorkspaceSplit } from './WorkspaceSplit';
import { contains, labels, remove, type DeskLayout, type Pane } from './deskLayout';
import type { Editor } from './workflowLibrary';
import { useDeskDrag } from './useDeskDrag';
import { LayoutMenu } from './LayoutMenu';
import { PaneThumbnail } from './PaneThumbnail';
import { OpenPaneMenu, PaneContextMenu, type PaneMenuTarget } from './PaneContextMenu';
import { PanelFocusButton } from './PanelFocusButton';

const skeletons = {
  chart: 'chart', market: 'table', favorites: 'table', detail: 'metrics',
  trade: 'form', ai: 'metrics', auto: 'metrics', positions: 'table', orders: 'table',
  history: 'nodes', orderbook: 'depth', recentTrades: 'table', news: 'feed',
  calendar: 'feed', smartmoney: 'metrics', etf: 'dashboard', marketData: 'dashboard',
  strategyStudio: 'nodes', riskCenter: 'dashboard', followFeed: 'feed',
  absorptionTape: 'metrics', sniperConsole: 'form',
} satisfies Record<Pane, ComponentProps<typeof PanelSkeleton>['shape']>;

export function DeskPanels({
  layout,
  defaultListSize,
  save,
  panels,
  marketTools,
  focus,
  editor,
}: {
  layout: DeskLayout;
  defaultListSize?: number;
  save: (tree: DeskLayout) => void;
  panels: Record<Pane, ReactNode>;
  marketTools: (id: 'market' | 'favorites') => ReactNode;
  focus?: Pane;
  editor?: Editor;
}) {
  const [menu, setMenu] = useState<PaneMenuTarget | null>(null);
  const dismiss = useCallback(() => setMenu(null), []);
  const remaining = menu ? remove(layout, menu.id) : null;
  const [historyHeader, setHistoryHeader] = useState<HTMLDivElement | null>(null);
  const [historyFull, setHistoryFull] = useState(false);
  useEffect(() => {
    if (!historyFull) return;
    if (!historyHeader) {
      setHistoryFull(false);
      return;
    }
    function exit(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog]')) {
        setHistoryFull(false);
      }
    }
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [historyFull, historyHeader]);
  const reduced = useReducedMotion();
  const { stage, hover, start, suppress } = useDeskDrag(layout, save);
  function render(node: DeskLayout, update: (n: DeskLayout) => void, path: string): ReactNode {
    if (!('tabs' in node)) {
      const hidden =
        focus && contains(node, focus) ? (contains(node.first, focus) ? 'second' : 'first') : undefined;
      const isMarketVerticalSplit =
        node.vertical &&
        'tabs' in node.first &&
        (node.first.tabs.includes('market') || node.first.tabs.includes('favorites'));
      return (
        <WorkspaceSplit
          vertical={node.vertical}
          size={node.size}
          initial={node.vertical ? (isMarketVerticalSplit && defaultListSize ? defaultListSize : 50) : 73}
          label="调整模块大小"
          hidden={hidden}
          splitPath={path}
          resize={(size) => update({ ...node, size })}
        >
          {render(node.first, (first) => update({ ...node, first }), path + 'a')}
          {render(node.second, (second) => update({ ...node, second }), path + 'b')}
        </WorkspaceSplit>
      );
    }
    const active = focus && node.tabs.includes(focus) ? focus : node.active;
    const solo = active === 'chart' && node.tabs.length === 1;
    const expanded = active === 'history' && historyFull;
    return (
      <section
        data-desk-group={path}
        onContextMenu={event => {
          const el = event.target;
          if (event.defaultPrevented || !(el instanceof Element) || !event.currentTarget.contains(el) ||
              el.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[role=menu],a[href]')) return;
          event.preventDefault();
          const tab = el.closest<HTMLElement>('[data-strip] [data-pane]')?.dataset.pane;
          const id = node.tabs.find(t => t === tab) ?? active;
          setMenu({ id, x: event.clientX, y: event.clientY });
        }}
        onPointerDown={e=>{
          const el=e.target as HTMLElement;
          if(active==='chart'&&!focus&&el.closest('[data-chart-drag]')&&!el.closest('button,input,select,label,[role=dialog],[role=radiogroup]'))start(e,'chart');
        }}
        className={cn(
          '@container/rail flex min-h-0 flex-col overflow-hidden bg-card text-xs',
          expanded ? 'fixed inset-0 z-30' : 'relative h-full rounded-xl',
        )}
      >
        {!focus && !solo && (
          <div
            data-strip=""
            onPointerDown={(e) => {
              if (!expanded && e.target === e.currentTarget) start(e, active);
            }}
            className={cn(
              'flex shrink-0 items-center gap-1 select-none',
              !expanded && 'cursor-grab',
              'overflow-x-auto px-2 py-1.5 [scrollbar-width:none]',
            )}
          >
            {expanded ? (
              <span className="shrink-0 px-2 py-1.5 text-[13px] font-medium">{labels.history}</span>
            ) : node.tabs.map((id) => (
              <button
                key={id}
                data-pane={id}
                title={'拖动布局 · ' + labels[id]}
                aria-label={labels[id]}
                aria-pressed={active === id}
                onPointerDown={(e) => start(e, id)}
                onClick={() => update({ ...node, active: id })}
                className={cn(
                  'flex shrink-0 cursor-grab touch-none items-center rounded-md text-[13px] font-medium hover:bg-muted active:cursor-grabbing',
                  'px-2 py-1.5',
                  active === id ? 'text-foreground' : 'text-muted-foreground',
                  hover?.id === id && 'opacity-40',
                )}
              >
                {labels[id]}
              </button>
            ))}
            {active === 'history' && (
              <>
                <div ref={setHistoryHeader} className="ml-auto flex shrink-0 cursor-default" />
                <div className="sticky right-0 shrink-0 bg-card">
                  <PanelFocusButton
                    full={expanded}
                    label={expanded ? '还原成交记录' : '放大成交记录'}
                    onToggle={() => setHistoryFull((full) => !full)}
                  />
                </div>
              </>
            )}
            {(active === 'market' || active === 'favorites') && marketTools(active)}
            {(active === 'news' || active === 'calendar') && (
              <button
                type="button"
                title="展开双栏全览（左快讯 + 右经济日历）"
                aria-label="展开双栏全览"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => useNewsStore.getState().setRadarExpanded(active)}
                className="ml-auto shrink-0 cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <Maximize2 size={14} />
              </button>
            )}
          </div>
        )}
        <motion.div
          key={active}
          initial={reduced ? false : { opacity: 0.55 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="flex min-h-0 flex-1 flex-col overflow-auto"
        >
          <Suspense fallback={<PanelSkeleton shape={skeletons[active]} label={`正在加载${labels[active]}`} />}>
            {active === 'history' ? (
              <PanelHeaderSlot.Provider value={historyHeader}>{panels[active]}</PanelHeaderSlot.Provider>
            ) : panels[active]}
          </Suspense>
        </motion.div>
      </section>
    );
  }
  return (
    <MotionConfig reducedMotion="user">
      <div
        className="flex h-full min-h-0 flex-col"
        onClickCapture={(e) => {
          if (e.detail && suppress.current) {
            e.preventDefault();
            e.stopPropagation();
            suppress.current = false;
          }
        }}
        onPointerDownCapture={() => {
          suppress.current = false;
        }}
      >
        {editor && (
          <LayoutMenu
            layout={layout}
            save={save}
            editor={editor}
            start={start}
            dragging={!!hover}
            suppress={suppress}
          />
        )}
        <div ref={stage} className="relative min-h-0 flex-1">
          <OpenPaneMenu.Provider value={setMenu}>
            {render(layout, save, '')}
          </OpenPaneMenu.Provider>
          {menu && contains(layout, menu.id) && (
            <PaneContextMenu target={menu} dismiss={dismiss} close={remaining ? () => {
              if (menu.id === 'history') setHistoryFull(false);
              save(remaining);
            } : undefined} />
          )}
          {hover && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.12 }}
              className="pointer-events-none absolute inset-0 z-40 flex items-center justify-between text-ai"
            >
              <ChevronLeft className="h-24 rounded-r-lg bg-ai/20" />
              <ChevronRight className="h-24 rounded-l-lg bg-ai/20" />
            </motion.div>
          )}
        </div>
        {createPortal(
          <AnimatePresence>
            {hover && (
              <motion.div
                key="drag"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.08 }}
                className="pointer-events-none fixed inset-0 z-[100] text-xs"
              >
                {hover.box && (
                  <motion.div
                    initial={{ ...hover.box, opacity: 0, scale: 0.985 }}
                    animate={{ ...hover.box, opacity: 1, scale: 1 }}
                    transition={{ duration: reduced ? 0 : 0.14, ease: [0.2, 0.8, 0.3, 1] }}
                    className="absolute grid place-items-center rounded-xl border border-ai/75 bg-ai/15"
                  >
                    <span className="rounded-lg bg-popover px-3 py-2 text-foreground shadow-lg">
                      {hover.title}
                    </span>
                  </motion.div>
                )}
                {hover.line && (
                  <motion.div
                    className="absolute rounded-full bg-ai"
                    initial={false}
                    animate={{
                      left: hover.line.left,
                      top: hover.line.top,
                      width: hover.line.width,
                      height: hover.line.height,
                    }}
                    transition={{ duration: reduced ? 0 : 0.09 }}
                  />
                )}
                <div
                  className="layout-popover-shadow absolute w-[184px] overflow-hidden rounded-xl border border-ai/50 bg-popover/95 p-1.5 text-foreground"
                  style={{
                    left: Math.min(innerWidth - 196, hover.x + 14),
                    top: Math.min(innerHeight - 134, hover.y + 16),
                  }}
                >
                  <div className="mb-1 flex items-center justify-between gap-1 px-1 text-[11px] font-semibold">
                    <span className="truncate">{labels[hover.id]}</span>
                    <span className="shrink-0 rounded bg-ai/15 px-1.5 py-0.5 text-[9.5px] font-medium text-ai">
                      {hover.title ?? '松开取消'}
                    </span>
                  </div>
                  <div className="h-[88px] w-full overflow-hidden rounded-md">
                    <div className="origin-top-left scale-[0.66]" style={{ width: '151.5%' }}>
                      <PaneThumbnail id={hover.id} />
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
      </div>
    </MotionConfig>
  );
}
