import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookmarkPlus, Database, Sparkles, Trash2, X } from 'lucide-react';
import type { ChartInterval } from './ChartPanel';
import { group, intelligenceDeskLayout, labels, panes, stackedIntelligenceDeskLayout, type DeskLayout } from './deskLayout';
import { isStudy, normalize, presets, studies, type Study } from './studyCatalog';
import { library, writeLibrary, legacyWorkflowTitles, DATA_WORKFLOW_TITLE, SNIPER_WORKFLOW_TITLE, type Workflow } from './workflowLibrary';
import {
  SmartLayoutPreview,
  StudySetThumbnail,
  WorkflowThumbnail,
  type BuiltinWorkflowVisual,
} from './WorkflowThumbnail';

type BuiltinWorkflowSpec = {
  id: string;
  title: string;
  tag: string;
  thesis: string;
  chips: string[];
  visual: BuiltinWorkflowVisual;
  period: ChartInterval;
  enabled: Study[];
  desktopLayout?: DeskLayout;
  mobileLayout?: DeskLayout;
};

const AI_ORIGINAL_WORKFLOWS: BuiltinWorkflowSpec[] = [
  {
    id: 'strategy-studio', title: 'AI 策略', tag: '策略工作室',
    thesis: '从自然语言或模板创建策略，编辑画布、验证历史表现，再授权模拟运行。',
    chips: ['策略画布', '历史回测', '模拟部署'], visual: 'studio',
    period: '15', enabled: [], desktopLayout: group('strategyStudio'), mobileLayout: group('strategyStudio'),
  },
  {
    id: 'risk-center', title: '账户风控', tag: '风险管理',
    thesis: '管理 AI 子账户和交易权限，设置交易限额、紧急熔断并查看操作记录。',
    chips: ['子账户', '风控规则', '审计日志'], visual: 'risk',
    period: '15', enabled: [], desktopLayout: group('riskCenter'), mobileLayout: group('riskCenter'),
  },
  {
    id: 'ai-squeeze',
    title: SNIPER_WORKFLOW_TITLE,
    tag: '独创 2D 引力云 + 狙击双舱',
    thesis:
      '原生 K 线底层铺设独创 2D 双极「AI 资金引力云」与筹码中枢脊线，叠加多空止损池能量剖面、扫损雷达与右侧吸收诊断/AI 狙击舱',
    chips: ['AI 资金引力云', '热力止损池', '扫损靶心', 'AI 狙击轨道', 'AI 狙击舱'],
    visual: 'ai-squeeze',
    period: '15',
    enabled: ['gravityCloud', 'sniperPools', 'sweepMarks', 'sniperOrbit', 'liquidations', 'cvd'],
    desktopLayout: {
      vertical: false,
      size: 73,
      first: group('chart'),
      second: {
        vertical: true,
        size: 46,
        first: group('absorptionTape', 'orderbook'),
        second: group('sniperConsole', 'positions'),
      },
    },
    mobileLayout: {
      vertical: true,
      size: 52,
      first: group('chart'),
      second: group('sniperConsole', 'absorptionTape', 'positions'),
    },
  },
];

const SYSTEM_WORKFLOWS: BuiltinWorkflowSpec[] = [
  {
    id: 'data-command',
    title: DATA_WORKFLOW_TITLE,
    tag: '宏观 × 资金 × 资讯',
    thesis: '左屏完整承载宏观风险偏好指数、跨资产对比与合约数据，右侧分列 BTC 现货 ETF/聪明钱共识与 7×24 快讯/经济日历',
    chips: ['宏观数据', 'ETF 资金', '聪明钱', '实时资讯', '经济日历'],
    visual: 'data-command',
    period: '15',
    enabled: [],
    desktopLayout: intelligenceDeskLayout,
    mobileLayout: stackedIntelligenceDeskLayout,
  },
  {
    id: 'liquidation-xray',
    title: '清算透视',
    tag: '杠杆脆弱区',
    thesis: '清算热力图叠加实时强平流、合约持仓量与资金费率',
    chips: ['清算热力图', '实时强平', '持仓量', '资金费率'],
    visual: 'liquidation-xray',
    period: '15',
    enabled: presets['清算透视'],
  },
  {
    id: 'capital-flow',
    title: '资金动向',
    tag: '主力仓位',
    thesis: '成交量配合合约未平仓量、主动买卖差与大户多空持仓比',
    chips: ['成交量', '持仓量', '主动买卖差', '大户多空比'],
    visual: 'capital-flow',
    period: '15',
    enabled: presets['资金动向'],
  },
  {
    id: 'trend-follow',
    title: '趋势跟踪',
    tag: '波段顺势',
    thesis: 'EMA 指数均线、布林带通道配合 MACD 与 RSI 动量指标',
    chips: ['成交量', 'EMA', '布林带', 'MACD', 'RSI'],
    visual: 'trend-follow',
    period: '15',
    enabled: presets['趋势跟踪'],
  },
  {
    id: 'orderflow-micro',
    title: '订单流',
    tag: '微观盘口',
    thesis: '盘口热力图、成交足迹、成交量分布 VPVR 与累计主动买卖差',
    chips: ['盘口热力图', '成交足迹', '成交量分布', '主动买卖差'],
    visual: 'orderflow-micro',
    period: '15',
    enabled: presets['订单流'],
  },
  {
    id: 'basic-chart',
    title: '基础看盘',
    tag: '量价视图',
    thesis: '标准 K 线价格行为与逐根成交量视图',
    chips: ['成交量'],
    visual: 'clean-chart',
    period: '15',
    enabled: presets['基础看盘'],
  },
  {
    id: 'blank-chart',
    title: '空白图表',
    tag: '纯净裸 K',
    thesis: '无叠加指标的纯净价格图表，适合自由画线推演',
    chips: ['仅价格'],
    visual: 'clean-chart',
    period: '15',
    enabled: [],
  },
];

export function builtinDefaultLayouts(title: string | undefined) {
  const spec = [...AI_ORIGINAL_WORKFLOWS, ...SYSTEM_WORKFLOWS].find(item => item.title === title);
  return spec?.desktopLayout
    ? { chartLayout: spec.desktopLayout, stackedLayout: spec.mobileLayout ?? spec.desktopLayout }
    : undefined;
}

const storageKey = 'chart-templates-v1';
const builtinNames = new Set([
  ...Object.keys(presets),
  ...legacyWorkflowTitles.keys(),
  '空白图表',
  '资讯', // 旧内置模板不出现在自定义模板列表
  ...AI_ORIGINAL_WORKFLOWS.map((w) => w.title),
  ...SYSTEM_WORKFLOWS.map((w) => w.title),
]);

function savedTemplates(): Record<string, Study[]> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return Object.fromEntries(
      Object.entries(saved).filter(
        (pair): pair is [string, Study[]] =>
          !builtinNames.has(pair[0]) && Array.isArray(pair[1]) && pair[1].every(isStudy),
      ),
    );
  } catch {
    return {};
  }
}

function buildWorkflowPayload(spec: BuiltinWorkflowSpec): Workflow | undefined {
  const isMobile = window.matchMedia('(max-width: 767px)').matches;
  if (isMobile) {
    if (spec.mobileLayout) {
      return { title: spec.title, enabled: spec.enabled, period: spec.period, layout: spec.mobileLayout };
    }
    if (spec.desktopLayout) {
      const rest = panes(spec.desktopLayout).filter((p) => p !== 'chart');
      const stacked: DeskLayout = rest.length
        ? { vertical: true, size: 52, first: group('chart'), second: group(rest[0], ...rest.slice(1)) }
        : group('chart');
      return { title: spec.title, enabled: spec.enabled, period: spec.period, layout: stacked };
    }
  }
  if (!spec.desktopLayout) {
    return undefined;
  }
  return {
    title: spec.title,
    enabled: spec.enabled,
    period: spec.period,
    layout: spec.desktopLayout,
  };
}

function WorkflowCard({
  spec,
  onSelect,
}: {
  spec: BuiltinWorkflowSpec;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group relative flex min-w-0 cursor-pointer flex-col rounded-xl border border-border bg-secondary p-3 text-left transition-colors hover:border-ring hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
    >
      <WorkflowThumbnail visual={spec.visual} />

      <div className="mt-2.5 flex w-full items-center justify-between gap-1.5">
        <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
          {spec.title}
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground/70 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
      </div>

      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
        {spec.thesis}
      </p>

      <div className="mt-2.5 flex flex-wrap gap-1 pt-0.5">
        {spec.chips.map((chip) => (
          <span
            key={chip}
            className="rounded-md border border-border/80 bg-muted/60 px-1.5 py-px text-[10px] font-medium text-muted-foreground"
          >
            {chip}
          </span>
        ))}
      </div>
    </button>
  );
}

export function WorkflowPicker({
  current,
  create,
  close,
}: {
  current: Study[];
  create: (title: string, enabled: Study[], workflow?: Workflow) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState(library);
  const [saved, setSaved] = useState(savedTemplates);
  const [draft, rename] = useState('');
  const name = draft.trim();
  const [error, failed] = useState(false);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function store(next: typeof saved) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      failed(false);
      rename('');
    } catch {
      failed(true);
    }
  }

  function launchSpec(spec: BuiltinWorkflowSpec) {
    const payload = buildWorkflowPayload(spec);
    if (payload) {
      create(spec.title, spec.enabled, payload);
    } else {
      create(spec.title, spec.enabled);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="new-desk-title"
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="layout-popover-shadow m-auto w-[min(840px,95vw)] max-w-none rounded-2xl border border-border bg-popover text-foreground backdrop:bg-background/75"
    >
      <div className="max-h-[88dvh] overflow-y-auto p-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <header className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 id="new-desk-title" className="text-base font-semibold tracking-tight">
              选择工作流
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              一键装载多面板分栏、周期与量价/链上/ETF 指标组合，创建独立工作区
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭工作流"
            className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            onClick={close}
          >
            <X size={17} />
          </button>
        </header>

        {/* 1. 用户自定义保存的工作流 */}
        {items.length > 0 && (
          <section className="mb-5">
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">我的工作流</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {items.map((item) => (
                <div
                  key={item.title}
                  className="group relative rounded-xl border border-border bg-secondary transition-colors hover:border-ring"
                >
                  <button
                    type="button"
                    onClick={() => create(item.title, item.enabled, item)}
                    className="w-full p-3 text-left"
                  >
                    <SmartLayoutPreview layout={item.layout} />
                    <div translate="no" className="mt-2.5 truncate pr-6 text-[13.5px] font-semibold">
                      {item.title}
                    </div>
                    <div className="mt-1 truncate text-[11px] text-muted-foreground">
                      {panes(item.layout)
                        .map((id) => labels[id])
                        .join(' · ')}
                    </div>
                  </button>
                  <button
                    type="button"
                    title="删除工作流"
                    aria-label={'删除工作流 ' + item.title}
                    className="absolute right-2 top-[118px] rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-sell"
                    onClick={() => {
                      if (!window.confirm('删除工作流「' + item.title + '」？已打开的工作区会保留。')) return;
                      const next = items.filter((i) => i !== item);
                      try {
                        writeLibrary(next);
                        setItems(next);
                      } catch {
                        failed(true);
                      }
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 2. 原创旗舰：原生 K 线二次开发猎杀图层 + 专属诊断/狙击双舱 */}
        <section className="mb-5">
          <div className="mb-2.5 flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-muted-foreground" />
            <h3 className="text-xs font-semibold tracking-wide text-foreground">AI 工作流</h3>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {AI_ORIGINAL_WORKFLOWS.map((spec) => (
              <WorkflowCard key={spec.id} spec={spec} onSelect={() => launchSpec(spec)} />
            ))}
          </div>
        </section>

        {/* 系统工作流与全域数据专席 */}
        <section>
          <div className="mb-2.5 flex items-center gap-1.5">
            <Database className="size-3.5 text-muted-foreground" />
            <h3 className="text-xs font-semibold tracking-wide text-foreground">系统工作流与数据专席</h3>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {SYSTEM_WORKFLOWS.map((spec) => (
              <WorkflowCard key={spec.id} spec={spec} onSelect={() => launchSpec(spec)} />
            ))}
          </div>
        </section>

        {/* 4. 自定义指标组合模板（兼容历史存档） */}
        <div className="mt-5 border-t border-border pt-3.5 text-xs">
          {Object.keys(saved).length > 0 && (
            <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {Object.entries(saved).map(([title, ids]) => (
                <div
                  key={title}
                  className="relative rounded-xl border border-border bg-secondary transition-colors hover:border-ring"
                >
                  <button
                    type="button"
                    className="w-full p-2.5 text-left"
                    onClick={() => create(title, ids)}
                  >
                    <StudySetThumbnail ids={ids} />
                    <div translate="no" className="mt-2 truncate pr-6 text-[13px] font-medium text-foreground">
                      {title}
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                      {ids.map((id) => studies[id][0]).join(' · ') || '仅价格'}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="absolute right-1.5 top-[114px] rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-sell"
                    aria-label={'删除模板 ' + title}
                    onClick={() =>
                      store(Object.fromEntries(Object.entries(saved).filter(([key]) => key !== title)))
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (name && !builtinNames.has(name)) store({ ...saved, [name]: normalize(current) });
            }}
          >
            <input
              maxLength={20}
              value={draft}
              onChange={(e) => rename(e.target.value)}
              placeholder="将当前图表指标组合保存为快捷模板…"
              className="min-w-0 flex-1 rounded-lg border border-input/80 bg-background/80 px-3 py-2 text-foreground outline-none focus:border-ring"
            />
            <button
              type="submit"
              disabled={!name || builtinNames.has(name)}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-secondary px-3 py-2 font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-45"
            >
              <BookmarkPlus size={15} />
              {Object.hasOwn(saved, name) ? '覆盖指标模板' : '保存指标模板'}
            </button>
          </form>
          {error && <p className="pt-2 text-warning">本地存储空间不足</p>}
        </div>
      </div>
    </dialog>
  );
}
