import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type AppPage = 'terminal' | 'news' | 'brain' | 'lab' | 'backtest';

export type WorkspaceModuleKey =
  | 'news'
  | 'chart'
  | 'orderbook'
  | 'positions'
  | 'aiCopilot'
  | 'tradePanel';

export interface WorkspaceModuleMeta {
  key: WorkspaceModuleKey;
  label: string;
  description: string;
  zone: '左侧主区' | '右侧通栏';
}

export const WORKSPACE_MODULES: WorkspaceModuleMeta[] = [
  {
    key: 'news',
    label: '实时情报雷达',
    description: 'Watcher 风格快讯流与突发事件注入',
    zone: '左侧主区',
  },
  {
    key: 'chart',
    label: 'K 线主图',
    description: '实时蜡烛图、均线与周期切换',
    zone: '左侧主区',
  },
  {
    key: 'orderbook',
    label: '盘口深度',
    description: '买卖盘深度挂单与逐笔成交',
    zone: '左侧主区',
  },
  {
    key: 'positions',
    label: '持仓与历史',
    description: '当前持仓、限价委托与交易节点图',
    zone: '左侧主区',
  },
  {
    key: 'aiCopilot',
    label: 'AI 决策引擎',
    description: '多方案策略推演与快讯自动交易',
    zone: '右侧通栏',
  },
  {
    key: 'tradePanel',
    label: '手动合约下单',
    description: '市价/限价开仓与自定义止盈止损',
    zone: '右侧通栏',
  },
];

export type ModuleVisibilityMap = Record<WorkspaceModuleKey, boolean>;

const DEFAULT_MODULES: ModuleVisibilityMap = {
  news: true,
  chart: true,
  orderbook: true,
  positions: true,
  aiCopilot: true,
  tradePanel: true,
};

interface LayoutState {
  activePage: AppPage;
  modules: ModuleVisibilityMap;
  setActivePage: (page: AppPage) => void;
  toggleModule: (key: WorkspaceModuleKey) => void;
  setModuleVisible: (key: WorkspaceModuleKey, visible: boolean) => void;
  resetModules: () => void;
}

export function getPageFromUrl(): AppPage {
  if (typeof window === 'undefined') return 'terminal';
  const param = new URLSearchParams(window.location.search).get('page');
  if (param === 'news' || param === 'brain' || param === 'lab' || param === 'backtest') return param;
  return 'terminal';
}

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set, get) => ({
      activePage: getPageFromUrl(),
      modules: { ...DEFAULT_MODULES },

      setActivePage: (page) => {
        if (get().activePage === page) return;
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          if (page === 'terminal') url.searchParams.delete('page');
          else url.searchParams.set('page', page);
          window.history.pushState(null, '', url);
        }
        set({ activePage: page });
      },

      toggleModule: (key) => {
        const current = get().modules;
        const nextVal = !current[key];
        // 至少保留 1 个可见模块，防止整个工作台被清空
        if (!nextVal) {
          const visibleCount = Object.values(current).filter(Boolean).length;
          if (visibleCount <= 1) return;
        }
        set({
          modules: {
            ...current,
            [key]: nextVal,
          },
        });
      },

      setModuleVisible: (key, visible) => {
        const current = get().modules;
        if (!visible) {
          const visibleCount = Object.values(current).filter(Boolean).length;
          if (visibleCount <= 1 && current[key]) return;
        }
        set({
          modules: {
            ...current,
            [key]: visible,
          },
        });
      },

      resetModules: () => set({ modules: { ...DEFAULT_MODULES } }),
    }),
    {
      name: 'ai-futures-modules-v1',
      partialize: (state) => ({ modules: state.modules }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        modules: {
          ...currentState.modules,
          ...((persistedState as Partial<LayoutState> | undefined)?.modules ?? {}),
        },
      }),
    }
  )
);
