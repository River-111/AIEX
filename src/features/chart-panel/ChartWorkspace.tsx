import { createStore, useStore, type StoreApi } from 'zustand';
import { GlassMenu, GlassMenuTrigger } from './liquid-glass/glass-menu';
import { WorkspaceTab } from './WorkspaceTab';
import { ToobitMark } from '@/components/ToobitMark';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { PanelsTopLeft, RotateCcw, Plus } from 'lucide-react';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { usePositionSelection } from '@/shared/paper-engine/positionSelection';
import { cn } from '@/shared/lib/cn';
import { ChartPanel, type ChartInterval } from './ChartPanel';
import { findChartAsset, type ChartAsset } from './chartAssets';
import {
  group, upgrade, contains, sameLayout, sanitizeLayout, isLegacyNewsLayout,
  intelligenceDeskLayout, stackedIntelligenceDeskLayout, type DeskLayout,
} from './deskLayout';
import { type DeskSizes } from './WorkspaceSplit';
import { MarketRail } from './MarketRail';

import { deskNavigation } from '@/shared/layout/deskNavigation';
import { WorkflowPicker, builtinDefaultLayouts } from './WorkflowPicker';
import { readStudio, type Study, type StudioSettings } from './studyCatalog';

import { library, writeLibrary, legacyWorkflowTitles, DATA_WORKFLOW_TITLE, type Workflow } from './workflowLibrary';
// Only the menu and its consumers should render when the trigger changes.
function LayoutMenuRoot({ store, children }: { store: StoreApi<boolean>; children: ReactNode }) {
  const open = useStore(store);
  return <GlassMenu open={open} onOpenChange={(next) => store.setState(next)}>{children}</GlassMenu>;
}

type Desk = {
  modified?: boolean;
  defaultLayouts?: Partial<Record<'chartLayout' | 'stackedLayout', DeskLayout>>;
  layoutVersion?: number;
  chartLayout?: DeskLayout;
  stackedLayout?: DeskLayout;
  title?: string;
  settings?: StudioSettings;
  uid?: string;
  id: number;
  symbol: string;
  period: ChartInterval;
  sizes?: DeskSizes;
};
const key = 'market-workspaces-v1';
function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      Array.isArray(data?.tabs) &&
      data.tabs.length &&
      data.tabs.every(
        (d: Desk) =>
          Number.isSafeInteger(d?.id) &&
          d.id > 0 &&
          findChartAsset(d.symbol).id === d.symbol &&
          ['1', '5', '15', '60', '240', 'D'].includes(d.period),
      ) &&
      data.tabs.some((d: Desk) => d.id === data.current)
    ) {
      const savedWorkflows = library();
      for (const tab of data.tabs as Desk[]) {
        const updatedTitle = tab.title && legacyWorkflowTitles.get(tab.title);
        if (updatedTitle) tab.title = updatedTitle;
        if (tab.defaultLayouts) {
          tab.defaultLayouts = {
            chartLayout: sanitizeLayout(tab.defaultLayouts.chartLayout).layout ?? undefined,
            stackedLayout: sanitizeLayout(tab.defaultLayouts.stackedLayout).layout ?? undefined,
          };
        } else {
          const saved = savedWorkflows.find(item => item.title === tab.title);
          tab.defaultLayouts = builtinDefaultLayouts(tab.title)
            ?? (saved && { chartLayout: saved.layout, stackedLayout: saved.layout });
        }
        let hadLegacyRadar = false;
        if (tab.chartLayout) {
          const res = sanitizeLayout(tab.chartLayout);
          tab.chartLayout = res.layout ?? undefined;
          hadLegacyRadar = hadLegacyRadar || res.migratedRadar;
        }
        if (tab.stackedLayout) {
          const res = sanitizeLayout(tab.stackedLayout);
          tab.stackedLayout = res.layout ?? undefined;
          hadLegacyRadar = hadLegacyRadar || res.migratedRadar;
        }
        if (hadLegacyRadar && (!tab.settings?.enabled || tab.settings.enabled.length === 0)) {
          tab.settings = {
            enabled: ['gravityCloud', 'sniperPools', 'sweepMarks', 'sniperOrbit', 'liquidations', 'cvd'],
          };
        }
        if (tab.layoutVersion === 2) continue;
        if (tab.chartLayout) tab.chartLayout = upgrade(tab.chartLayout);
        if (tab.stackedLayout) tab.stackedLayout = upgrade(tab.stackedLayout);
        tab.layoutVersion = 2;
      }
      const savedTabs = data.tabs as Desk[];
      const tabs = savedTabs.filter(tab => {
        const layouts = [tab.chartLayout, tab.stackedLayout].filter((layout): layout is DeskLayout => !!layout);
        return tab.title !== '资讯' || tab.modified || !layouts.length || !layouts.every(isLegacyNewsLayout);
      });
      if (!tabs.length) {
        const active = savedTabs.find(tab => tab.id === data.current)!;
        tabs.push({
          ...active,
          title: DATA_WORKFLOW_TITLE,
          chartLayout: undefined,
          stackedLayout: undefined,
          defaultLayouts: { chartLayout: intelligenceDeskLayout, stackedLayout: stackedIntelligenceDeskLayout },
        });
      }
      const current = tabs.find(tab => tab.id === data.current)
        ?? tabs.find(tab => tab.title === DATA_WORKFLOW_TITLE)
        ?? tabs[0];
      return { tabs, current: current.id };
    }
  } catch {
    /* Ignore invalid saved layouts. */
  }
  return {
    tabs: [
      { id: 1, symbol: useMarketStore.getState().activeSymbol as string, period: '15' as ChartInterval },
    ],
    current: 1,
  };
}

const MARKET_DEFAULT_ROWS = 8;
const MARKET_HEADER_PX = 101;
const MARKET_ROW_PX = 36;
function calcDefaultMarketListSize(viewportHeight: number) {
  const usableHeight = Math.max(480, viewportHeight - 60);
  const pct = ((MARKET_HEADER_PX + MARKET_ROW_PX * MARKET_DEFAULT_ROWS) / usableHeight) * 100;
  return Math.round(Math.max(25, Math.min(72, pct)) * 10) / 10;
}

const ResetLayoutButton = memo(function ResetLayoutButton({
  visible,
  onReset,
}: {
  visible: boolean;
  onReset: () => void;
}) {
  return (
    <div
      className={cn(
        'grid shrink-0 transition-[grid-template-columns,opacity] duration-200 ease-out',
        visible ? 'grid-cols-[1fr] opacity-100' : 'pointer-events-none grid-cols-[0fr] opacity-0',
      )}
      aria-hidden={!visible}
    >
      <div className="overflow-hidden">
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
          title="恢复默认布局"
          aria-label="恢复默认布局"
          className={cn(
            'rounded-lg p-2 text-muted-foreground transition-transform duration-200 ease-out hover:bg-card hover:text-foreground',
            visible ? 'scale-100' : 'scale-75',
          )}
          onClick={onReset}
        >
          <RotateCcw size={15} />
        </button>
      </div>
    </div>
  );
});

export function ChartWorkspace({
  trade,
  ai,
  auto,
  positions,
  extras,
  onFeeds,
  navigation,
  settings,
  account,
}: {
  extras: React.ComponentProps<typeof MarketRail>['extras'];
  onFeeds: (feeds: { news: boolean; smart: boolean }) => void;
  navigation: ReactNode;
  settings: ReactNode;
  account: ReactNode;
  trade: ReactNode;
  ai: ReactNode;
  auto: ReactNode;
  positions: ReactNode;
}) {
  const [state, save] = useState(restore);
  const { tabs, current } = state;
  const navigate = useLayoutStore((s) => s.setActivePage);
  const [draggedTab, setDraggedTab] = useState<number>();
  const tabDragX = useMotionValue(0);
  const tabDragY = useMotionValue(0);
  const reducedMotion = useReducedMotion();
  const dragImage = useRef<HTMLCanvasElement>(null);
  const draggedWorkspace = tabs.find(tab => tab.id === draggedTab);
  useEffect(() => {
    if (draggedTab === undefined) return;
    const track = (event: globalThis.DragEvent) => {
      tabDragX.set(Math.min(event.clientX + 14, window.innerWidth - 10));
      tabDragY.set(Math.min(event.clientY + 17, window.innerHeight - 27));
    };
    window.addEventListener('dragover', track, true);
    return () => window.removeEventListener('dragover', track, true);
  }, [draggedTab, tabDragX, tabDragY]);
  const lastTabSwapX = useRef<number | undefined>(undefined);
  function endTabDrag() {
    setDraggedTab(undefined);
    lastTabSwapX.current = undefined;
  }
  const [picker, showPicker] = useState(false);
  const [menuStore] = useState(() => createStore<boolean>(() => false));
  const [history, remember] = useState<DeskLayout[]>([]);
  const desk = tabs.find((t) => t.id === current)!;
  const asset = findChartAsset(desk.symbol);
  const [stacked, stack] = useState(() => window.innerWidth < 768);
  const [defaultListSize, setDefaultListSize] = useState(() => calcDefaultMarketListSize(window.innerHeight));
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => stack(query.matches);
    const updateHeight = () => setDefaultListSize(calcDefaultMarketListSize(window.innerHeight));
    query.addEventListener('change', update);
    window.addEventListener('resize', updateHeight);
    return () => {
      query.removeEventListener('change', update);
      window.removeEventListener('resize', updateHeight);
    };
  }, []);
  const axis = stacked ? 'stacked' : 'chart';
  const layoutKey = stacked ? 'stackedLayout' : 'chartLayout';
  const axisSize = desk.sizes?.[axis] ?? (stacked ? 50 : 73);
  const listSize = desk.sizes?.list ?? defaultListSize;
  const defaultLayout = useMemo<DeskLayout>(
    () => ({
      vertical: stacked,
      size: axisSize,
      first: group('chart'),
      second: {
        vertical: true,
        size: listSize,
        first: group('market', 'favorites'),
        second: group('detail', 'trade', 'ai', 'auto', 'positions'),
      },
    }),
    [stacked, axisSize, listSize],
  );
  const baseLayout = desk.defaultLayouts?.[layoutKey] ?? defaultLayout;
  const layout = desk[layoutKey] ?? baseLayout;
  const visible = useLayoutStore((s) => s.activePage === 'terminal');
  const active = useMarketStore((s) => s.activeSymbol);
  const setSymbol = useMarketStore((s) => s.setActiveSymbol);
  const news = visible && (
    contains(layout, 'news') || contains(layout, 'calendar') || contains(layout, 'etf') ||
    contains(layout, 'marketData') || contains(layout, 'detail') || contains(layout, 'ai') || contains(layout, 'auto')
  );
  const smart = visible && (contains(layout, 'news') || contains(layout, 'smartmoney') || contains(layout, 'followFeed') || contains(layout, 'ai'));
  useEffect(() => onFeeds({ news, smart }), [news, smart, onFeeds]);
  useEffect(() => {
    menuStore.setState(false);
    remember([]);
  }, [current, menuStore]);
  useEffect(() => {
    if (!visible) menuStore.setState(false);
  }, [visible, menuStore]);
  const patch = (change: Partial<Desk>, recordHistory = true) => {
    if (recordHistory && layoutKey in change) {
      remember((prev) => [...prev.slice(-29), layout]);
    }
    save((s) => ({
      ...s,
      tabs: s.tabs.map((t) => (t.id === s.current ? { ...t, layoutVersion: 2, ...change } : t)),
    }));
  };
  function select(next: ChartAsset) {
    if (next.coreSymbol) setSymbol(next.coreSymbol);
    patch({ symbol: next.id });
  }
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(state));
  }, [state]);
  useEffect(() => {
    if (visible && asset.coreSymbol) setSymbol(asset.coreSymbol);
  }, [visible, asset, current, setSymbol]);
  useEffect(() => {
    if (!visible) return;
    const sync = (symbol: string) =>
      save((s) => ({
        ...s,
        tabs: s.tabs.map((t) => (t.id === s.current ? { ...t, symbol } : t)),
      }));
    const off = useMarketStore.subscribe((s, prev) => {
      if (s.activeSymbol !== prev.activeSymbol) sync(s.activeSymbol);
    });
    const unselect = usePositionSelection.subscribe((s) => {
      if (s.selected) sync(s.selected.symbol);
    });
    return () => {
      off();
      unselect();
    };
  }, [visible]);
  const add = (title: string, enabled: Study[], workflow?: Workflow) => {
    menuStore.setState(false);
    showPicker(false);
    navigate('terminal');
    const id = Math.max(...tabs.map((t) => t.id)) + 1;
    save({
      tabs: [
        ...tabs,
        {
          ...desk,
          modified: false,
          layoutVersion: 2,
          chartLayout: undefined,
          stackedLayout: undefined,
          defaultLayouts: builtinDefaultLayouts(title)
            ?? (workflow && { chartLayout: workflow.layout, stackedLayout: workflow.layout }),
          period: workflow?.period ?? desk.period,
          sizes: undefined,
          id,
          title,
          settings: { enabled },
          symbol: asset.id,
          uid: crypto.randomUUID?.() ?? String(Date.now()),
        },
      ],
      current: id,
    });
  };
  useEffect(() => deskNavigation.subscribe(({ target }) => {
    if (!target) return;
    const title = target === 'riskCenter' ? '账户风控' : '模拟交易';
    const symbol = useMarketStore.getState().activeSymbol;
    const existing = tabs.find(t => t.title === title && contains(t[layoutKey] ?? t.defaultLayouts?.[layoutKey] ?? defaultLayout, target));
    if (existing) {
      save(s => ({ current: existing.id, tabs: s.tabs.map(t => t.id === existing.id ? { ...t, symbol } : t) }));
      return;
    }
    const nextLayout = target === 'riskCenter' ? group(target) : {
      vertical: true, size: 62, first: group('chart'), second: group('positions', 'orders', 'history'),
    };
    add(title, [], { title, period: desk.period, enabled: [], layout: nextLayout });
    save(s => ({ ...s, tabs: s.tabs.map(t => t.id === s.current ? { ...t, symbol } : t) }));
  }));
  const editor = visible
    ? {
        menuStore,
        cancel: () => menuStore.setState(false),
        canUndo: history.length > 0,
        undo: () => {
          if (history.length) {
            const prevLayout = history[history.length - 1];
            remember(history.slice(0, -1));
            patch({ [layoutKey]: prevLayout }, false);
          }
        },
        commit: (title: string) => {
          const items = library();
          if (items.some((item) => item.title === title)) return false;
          const item = { title, layout, period: desk.period, enabled: readStudio(desk.settings).enabled };
          try {
            writeLibrary([...items, item]);
          } catch {
            return false;
          }
          add(title, item.enabled, item);
          return true;
        },
      }
    : undefined;
  const handleResetLayout = useCallback(() => {
    save((s) => ({
      ...s,
      tabs: s.tabs.map((t) =>
        t.id === s.current ? { ...t, layoutVersion: 2, [layoutKey]: undefined, sizes: undefined, modified: false } : t,
      ),
    }));
  }, [layoutKey]);
  const showResetLayout = visible && !!desk[layoutKey] && !sameLayout(layout, baseLayout);
  return (
    <LayoutMenuRoot store={menuStore}>
      <header className="flex min-h-[48px] min-w-0 items-center gap-1 px-2 text-xs">
        <span className="flex shrink-0 items-center px-1.5">
          <ToobitMark className="size-6 sm:hidden" />
          <ToobitMark variant="wordmark" className="hidden h-[26px] w-[109px] sm:block" />
        </span>
        <span className="mx-1 h-5 w-px shrink-0 bg-border" />
        <div className="flex min-w-0 items-center self-stretch gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          <div className="relative flex shrink-0 self-end gap-px">
            {tabs.map((tab, i) => (
              <WorkspaceTab
                key={tab.id}
                name={tab.title || `工作区 ${tab.id}`}
                active={visible && tab.id === current}
                disabled={false}
                index={i}
                count={tabs.length}
                dragging={draggedTab === tab.id}
                dragStart={event => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', String(tab.id));
                  if (dragImage.current) event.dataTransfer.setDragImage(dragImage.current, 0, 0);
                  tabDragX.set(event.clientX + 14);
                  tabDragY.set(event.clientY + 17);
                  setDraggedTab(tab.id);
                }}
                dragOver={event => {
                  if (draggedTab === undefined) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  if (draggedTab === tab.id) return;
                  const x = event.clientX;
                  const target = event.currentTarget.parentElement;
                  const strip = target?.parentElement;
                  if (!target || !strip) return;
                  // Use the layout slot, independent of Motion's temporary translation.
                  const center = strip.getBoundingClientRect().left + target.offsetLeft + target.offsetWidth / 2;
                  const sourceIndex = tabs.findIndex(item => item.id === draggedTab);
                  if (sourceIndex < 0) return;
                  const forward = sourceIndex < i;
                  if (forward ? x < center : x > center) return;
                  const lastX = lastTabSwapX.current;
                  if (lastX !== undefined && (forward ? x <= lastX + 3 : x >= lastX - 3)) return;
                  lastTabSwapX.current = x;
                  save(state => {
                    const from = state.tabs.findIndex(item => item.id === draggedTab);
                    const to = state.tabs.findIndex(item => item.id === tab.id);
                    if (from < 0 || to < 0 || from === to || (from < to) !== forward) return state;
                    const reordered = [...state.tabs];
                    const [moving] = reordered.splice(from, 1);
                    reordered.splice(to, 0, moving);
                    return { ...state, tabs: reordered };
                  });
                }}
                drop={event => {
                  if (draggedTab === undefined) return;
                  event.preventDefault();
                  endTabDrag();
                }}
                dragEnd={endTabDrag}
                select={() => {
                  navigate('terminal');
                  save({ ...state, current: tab.id });
                }}
                duplicate={() => {
                  const id = Math.max(...tabs.map(t => t.id)) + 1;
                  const copy = { ...tab, id, uid: crypto.randomUUID?.() ?? String(Date.now()),
                    title: (tab.title || `工作区 ${tab.id}`) + ' 副本' };
                  const next = [...tabs];
                  next.splice(i + 1, 0, copy);
                  navigate('terminal');
                  save({ tabs: next, current: id });
                }}
                move={step => {
                  const next = [...tabs];
                  next.splice(i, 1);
                  next.splice(i + step, 0, tab);
                  save({ ...state, tabs: next });
                }}
                remove={() => save({
                  ...state, tabs: tabs.filter(t => t !== tab),
                  current: tab.id === current ? tabs[i > 0 ? i - 1 : 1].id : current,
                })}
              />
            ))}
          </div>
          <button
            title="新增工作区"
            aria-label="新增工作区"
            onClick={() => {
              menuStore.setState(false);
              showPicker(true);
            }}
            className="shrink-0 rounded-lg p-2 hover:bg-card"
          >
            <Plus size={16} />
          </button>
        </div>
        {/* Keep the glass canvas outside the scrolling tab strip so its rim can overshoot. */}
        {visible && (
          <GlassMenuTrigger
            title="编辑布局"
            aria-label="编辑布局"
            className="z-10 size-8! overflow-visible px-0!"
          >
            <PanelsTopLeft size={16} />
          </GlassMenuTrigger>
        )}
        <div className="min-w-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none] empty:hidden">
          {navigation}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {account && (
            <div className="max-w-[55vw] sm:max-w-[min(48vw,calc(100vw-270px))] overflow-x-auto [scrollbar-width:none]">
              {account}
            </div>
          )}
          {settings}
          <ResetLayoutButton visible={showResetLayout} onReset={handleResetLayout} />
        </div>
      </header>
      <canvas ref={dragImage} width={1} height={1} aria-hidden="true" className="pointer-events-none fixed -left-3 top-0" />
      {createPortal(
        <AnimatePresence>
          {draggedWorkspace && (
            <motion.div
              key={draggedWorkspace.id}
              aria-hidden="true"
              data-workflow-drag-preview=""
              className="pointer-events-none fixed left-0 top-0 z-[100] max-w-48 truncate rounded-lg border border-ai/40 bg-popover px-2.5 py-1 text-xs font-medium text-foreground shadow-lg"
              style={{ x: tabDragX, y: tabDragY }}
              initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.13 }}
            >
              {draggedWorkspace.title || `工作区 ${draggedWorkspace.id}`}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
      {picker && (
        <WorkflowPicker
          current={readStudio(desk.settings).enabled}
          create={add}
          close={() => showPicker(false)}
        />
      )}
      <main
        inert={!visible}
        className={cn(
          'trading-workspace col-start-1 row-start-2 flex min-h-0 min-w-0 flex-col px-1.5 pb-1.5',
          !visible && 'invisible',
        )}
      >
        <div className="min-h-0 flex-1">
          <MarketRail
            extras={extras}
            menuStore={menuStore}
            editor={editor}
            key={desk.id}
            layout={layout}
            defaultListSize={defaultListSize}
            save={(next) =>
              patch({ [layoutKey]: next, modified: desk.modified || !sameLayout(layout, next) })
            }
            chart={
              <ChartPanel
                workspace={{
                  id: desk.uid ?? String(desk.id),
                  settings: desk.settings,
                  configure: (settings) => patch({ settings }),
                  asset,
                  select,
                  period: desk.period,
                  changePeriod: (period) => patch({ period }),
                }}
              />
            }
            asset={asset}
            select={select}
            positions={positions}
            trade={asset.coreSymbol === active ? trade : null}
            ai={asset.coreSymbol === active ? ai : null}
            auto={asset.coreSymbol === active ? auto : null}
          />
        </div>
      </main>
    </LayoutMenuRoot>
  );
}
