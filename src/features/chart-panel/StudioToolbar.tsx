import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CandlestickChart,
  ChartArea,
  ChartNoAxesCombined,
  Check,
  ChartSpline,
  ChartBar,
  ChartNoAxesGantt,
  GripHorizontal,
  Layers,
  Rewind,
  Search,
  Sigma,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { PanelFocusButton } from './PanelFocusButton';
import { useMarkSettings, markNames, type Mark } from './markSettings';
import { groups, isPane, studies, type StudioSettings } from './studyCatalog';
import type { ChartStyle } from './BinanceChart';

type Menu = 'studies' | 'style';
export type Configure = (update: Partial<StudioSettings>) => void;
const styles = [
  ['candles', '蜡烛图', CandlestickChart],
  ['hollow', '空心蜡烛图', CandlestickChart],
  ['bars', '美国线 (OHLC)', ChartBar],
  ['line', '折线图', ChartNoAxesCombined],
  ['smooth', '平滑曲线', ChartSpline],
  ['step', '阶梯线', ChartNoAxesGantt],
  ['area', '面积图', ChartArea],
] as const;
const item =
  'flex items-center gap-1.5 rounded-md px-2 py-1.5 whitespace-nowrap font-medium transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40';
const titles: Record<Menu, string> = { studies: '指标与图层', style: '图表类型' };

const stopLayerLeak = (e: React.SyntheticEvent) => {
  e.stopPropagation();
};

function constrainPanel(left: number, top: number, { width, height }: DOMRect) {
  return {
    left: Math.max(10, Math.min(left, window.innerWidth - width - 10)),
    top: Math.max(10, Math.min(top, window.innerHeight - height - 10)),
  };
}

export function StudioToolbar({
  options,
  configure,
  style,
  setStyle,
  replay,
  onReplay,
  onObjects,
}: {
  options: StudioSettings;
  configure: Configure;
  style: ChartStyle;
  setStyle: (v: ChartStyle) => void;
  replay: boolean;
  onReplay: () => void;
  onObjects: () => void;
}) {
  const { enabled } = options;
  const [menu, open] = useState<Menu>();
  const [query, search] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 56,
    left: 16,
    maxHeight: 460,
  });
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const moved = useRef(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    moved.current = false;
    drag.current = null;
    if (!menu) return;
    const button = root.current?.querySelector('button[aria-expanded="true"]');
    if (!button) return;
    const align = () => {
      if (moved.current && panel.current) {
        const rect = panel.current.getBoundingClientRect();
        const position = constrainPanel(rect.left, rect.top, rect);
        if (position.left !== rect.left || position.top !== rect.top) {
          setCoords((prev) => ({ ...prev, ...position }));
        }
        return;
      }
      const anchor = button.getBoundingClientRect();
      const width = menu === 'studies' ? Math.min(540, window.innerWidth - 20) : 224;
      const rawLeft =
        menu === 'studies' ? anchor.left + anchor.width / 2 - width / 2 : anchor.left;
      const left = Math.max(10, Math.min(rawLeft, window.innerWidth - width - 10));
      const top = Math.min(window.innerHeight - 180, anchor.bottom + 8);
      const maxHeight = Math.max(220, Math.min(window.innerHeight - top - 16, 540));
      setCoords({ top, left, maxHeight });
    };
    align();
    // 搜索结果数量变化时，保证展开后的面板仍在视口内。
    const observer = new ResizeObserver(() => {
      if (moved.current) align();
    });
    if (panel.current && menu === 'studies') observer.observe(panel.current);
    window.addEventListener('resize', align);
    document.addEventListener('scroll', align, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', align);
      document.removeEventListener('scroll', align, true);
    };
  }, [menu]);

  const [, styleName, StyleIcon] = styles.find((t) => t[0] === style)!;
  const paneCount = enabled.filter(isPane).length;

  useEffect(() => {
    if (!menu) return;
    function outside(e: PointerEvent) {
      const target = e.target as HTMLElement;
      if (panel.current?.contains(target)) return;
      if (root.current?.contains(target) && target.closest('button[aria-expanded]')) return;
      open(undefined);
    }
    function keydown(e: KeyboardEvent) {
      if (e.key === 'Escape') open(undefined);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keydown);
    };
  }, [menu]);

  function trigger(id: Menu, children: ReactNode) {
    return (
      <button
        type="button"
        title={id === 'style' ? styleName : titles[id]}
        aria-label={titles[id]}
        aria-expanded={menu === id}
        onClick={() => {
          search('');
          open(menu === id ? undefined : id);
        }}
        className={cn(item, menu === id && 'bg-secondary text-ai')}
      >
        {children}
      </button>
    );
  }

  const normalizedQuery = query.trim().toLowerCase();

  return (
    <div ref={root} className="shrink-0 text-xs">
      <div className="flex items-center gap-0.5 [&_button]:cursor-pointer">
        {trigger('style', <StyleIcon size={17} />)}
        {trigger('studies', <Sigma size={17} />)}
        <button
          type="button"
          title={replay ? '退出回放' : '回放'}
          aria-label={replay ? '退出回放' : '回放'}
          onClick={onReplay}
          aria-pressed={replay}
          className={cn(item, replay && 'bg-ai/10 text-ai')}
        >
          <Rewind size={17} />
        </button>
      </div>

      {menu &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label={titles[menu]}
            style={{
              top: coords.top,
              left: coords.left,
              maxHeight: menu === 'studies' ? `min(${coords.maxHeight}px, 100vh - 20px)` : coords.maxHeight,
              width: menu === 'studies' ? 'min(540px, calc(100vw - 20px))' : 224,
            }}
            onPointerDown={stopLayerLeak}
            onPointerMove={stopLayerLeak}
            onMouseDown={stopLayerLeak}
            onMouseMove={stopLayerLeak}
            onWheel={stopLayerLeak}
            className="layout-popover-shadow fixed z-[90] flex flex-col overflow-hidden rounded-xl border border-input/85 bg-card text-xs text-foreground"
          >
            {/* 固定顶栏 */}
            <div
              className={cn(
                'flex shrink-0 items-center justify-between border-b border-border/80 bg-muted/45 px-3.5 py-2.5',
                menu === 'studies' && 'touch-none cursor-grab select-none active:cursor-grabbing',
              )}
              onPointerDown={(e) => {
                if (menu !== 'studies' || !e.isPrimary || e.button !== 0 || drag.current) return;
                if ((e.target as Element).closest('button') || !panel.current) return;
                const rect = panel.current.getBoundingClientRect();
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
              }}
              onPointerMove={(e) => {
                const start = drag.current;
                if (!start || start.id !== e.pointerId || !panel.current) return;
                moved.current = true;
                const rect = panel.current.getBoundingClientRect();
                const position = constrainPanel(e.clientX - start.x, e.clientY - start.y, rect);
                setCoords((prev) => ({ ...prev, ...position }));
              }}
              onLostPointerCapture={(e) => {
                if (drag.current?.id === e.pointerId) drag.current = null;
              }}
            >
              <div className="flex items-center gap-2">
                {menu === 'studies' && <GripHorizontal size={15} className="text-muted-foreground" />}
                <span className="text-[13px] font-semibold tracking-tight text-foreground">
                  {titles[menu]}
                </span>
                {menu === 'studies' && (
                  <span className="rounded-md bg-secondary px-1.5 py-0.5 font-tabular text-[10px] font-medium text-muted-foreground">
                    已开 {enabled.length} · 副图 {paneCount}/4
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-label="关闭菜单"
                className="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                onClick={() => open(undefined)}
              >
                <X size={14} />
              </button>
            </div>

            {menu === 'studies' ? (
              <>
                {/* 固定搜索与快捷工具条 */}
                <div className="shrink-0 space-y-2 border-b border-border/70 bg-card px-3.5 py-2.5">
                  <label className="flex items-center gap-2 rounded-lg border border-input/80 bg-muted/70 px-2.5 py-1.5 text-muted-foreground transition-colors focus-within:border-ai focus-within:bg-background/85 focus-within:text-foreground">
                    <Search size={13} className="shrink-0" />
                    <input
                      autoFocus
                      placeholder="搜索指标名称、缩写或数据源…"
                      className="min-w-0 w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground/75 outline-none"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label="清除搜索"
                        onClick={() => search('')}
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </label>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>点击卡片即时叠加或移除</span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-secondary hover:text-foreground"
                        onClick={() => {
                          onObjects();
                          open(undefined);
                        }}
                      >
                        <Layers size={12} />
                        管理绘图
                      </button>
                      <button
                        type="button"
                        disabled={!enabled.length}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-sell/12 hover:text-sell disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => configure({ enabled: [] })}
                      >
                        <Trash2 size={12} />
                        清空指标
                      </button>
                    </div>
                  </div>
                </div>

                {/* 可滚动指标分组区 */}
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {groups.map(([group, ids]) => {
                    const matches = ids.filter((id) =>
                      (id + ' ' + studies[id].join(' ')).toLowerCase().includes(normalizedQuery),
                    );
                    if (!matches.length) return null;
                    const activeInGroup = matches.filter((id) => enabled.includes(id)).length;
                    return (
                      <section key={group} className="space-y-2">
                        <div className="flex items-center justify-between px-0.5">
                          <h4 className="text-[11px] font-semibold tracking-wide text-foreground/85">
                            {group}
                          </h4>
                          {activeInGroup > 0 && (
                            <span className="rounded bg-ai/15 px-1.5 py-0.5 font-tabular text-[10px] font-medium text-ai">
                              {activeInGroup} 项已启用
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {matches.map((id) => {
                            const checked = enabled.includes(id);
                            const disabled = !checked && isPane(id) && paneCount >= 4;
                            return (
                              <button
                                key={id}
                                type="button"
                                aria-pressed={checked}
                                disabled={disabled}
                                title={disabled ? '最多同时开启 4 个副图，请先移除一个' : studies[id][1]}
                                onClick={() =>
                                  configure({
                                    enabled: checked
                                      ? enabled.filter((t) => t !== id)
                                      : [...enabled, id],
                                  })
                                }
                                className={cn(
                                  'group flex min-w-0 cursor-pointer flex-col gap-1 overflow-hidden rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                                  checked
                                    ? 'border-ai/50 bg-ai/12'
                                    : 'border-border/80 bg-muted/60 hover:border-input hover:bg-secondary/85',
                                )}
                              >
                                <div className="flex min-w-0 items-center justify-between gap-2">
                                  <span
                                    className={cn(
                                      'truncate text-xs font-medium',
                                      checked ? 'text-ai' : 'text-foreground',
                                    )}
                                  >
                                    {studies[id][0]}
                                  </span>
                                  <span
                                    className={cn(
                                      'flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                                      checked
                                        ? 'border-ai bg-ai text-ai-foreground'
                                        : 'border-border/90 bg-card/80 text-transparent group-hover:border-muted-foreground/60',
                                    )}
                                  >
                                    <Check size={10} strokeWidth={2.5} />
                                  </span>
                                </div>
                                <span className="line-clamp-2 break-words text-[10.5px] leading-4 text-muted-foreground">
                                  {studies[id][1]}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}

                  {!groups.some(([, ids]) =>
                    ids.some((id) =>
                      (id + ' ' + studies[id].join(' ')).toLowerCase().includes(normalizedQuery),
                    ),
                  ) && (
                    <div className="py-8 text-center text-xs text-muted-foreground">
                      没有匹配的指标，试试输入 EMA / MACD / 热力 / FVG
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-1 p-2">
                {styles.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={style === id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors',
                      style === id
                        ? 'bg-ai/14 text-ai'
                        : 'text-foreground/90 hover:bg-secondary hover:text-foreground',
                    )}
                    onClick={() => {
                      setStyle(id);
                      open(undefined);
                    }}
                  >
                    <Icon size={15} />
                    <span className="truncate">{label}</span>
                    {style === id && <Check size={13} className="ml-auto shrink-0" />}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ChartActions({ full, onFull }: { full: boolean; onFull: () => void }) {
  const [open, toggle] = useState(false);
  const [coords, setCoords] = useState<{ top: number; right: number }>({ top: 56, right: 16 });
  const root = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const settings = useMarkSettings();

  useLayoutEffect(() => {
    if (!open) return;
    const btn = root.current?.querySelector('button[aria-expanded="true"]');
    if (!btn) return;
    const align = () => {
      const rect = btn.getBoundingClientRect();
      setCoords({
        top: Math.min(window.innerHeight - 200, rect.bottom + 8),
        right: Math.max(10, window.innerWidth - rect.right),
      });
    };
    align();
    window.addEventListener('resize', align);
    return () => window.removeEventListener('resize', align);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      const target = e.target as Node;
      if (dialogRef.current?.contains(target) || root.current?.contains(target)) return;
      toggle(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') toggle(false);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={root} className="flex shrink-0 items-center pr-1.5 text-xs">
      <button
        type="button"
        className={cn(item, open && 'bg-secondary text-ai')}
        title="持仓标记线"
        aria-label="持仓标记线"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <SlidersHorizontal size={16} />
      </button>
      <PanelFocusButton full={full} label={full ? '退出专注' : '专注看图'} onToggle={onFull} />
      {open &&
        createPortal(
          <div
            ref={dialogRef}
            role="dialog"
            aria-label="持仓标记线设置"
            style={{ top: coords.top, right: coords.right }}
            onPointerDown={stopLayerLeak}
            onPointerMove={stopLayerLeak}
            onMouseDown={stopLayerLeak}
            onMouseMove={stopLayerLeak}
            onWheel={stopLayerLeak}
            className="layout-popover-shadow fixed z-[90] w-52 rounded-xl border border-input/85 bg-card p-2.5 text-xs text-foreground"
          >
            <strong className="mb-1.5 block px-2 text-xs font-semibold">持仓标记线</strong>
            <div className="space-y-1">
              {(Object.keys(markNames) as Mark[]).map((id) => (
                <label
                  key={id}
                  className="flex cursor-pointer items-center justify-between rounded-lg bg-muted/50 px-2.5 py-2 transition-colors hover:bg-secondary/85"
                >
                  <span>{markNames[id]}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={settings.lines[id]}
                    onChange={() => settings.toggle(id)}
                    className="h-4 w-7 cursor-pointer appearance-none rounded-full bg-muted-foreground/40 p-0.5 transition-colors before:block before:size-3 before:rounded-full before:bg-background before:transition-transform checked:bg-ai checked:before:translate-x-3"
                  />
                </label>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
