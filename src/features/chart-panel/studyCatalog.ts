import type { FlowId } from './flow';
import type { HeatId } from './heatLayer';
import type { ChartInterval } from './ChartPanel';

export const studies = {
  heat: ['清算热力图', '基于历史成交量和假设杠杆的相对强度估算'],
  gravityCloud: ['AI 资金引力云', '独创 2D 双极资金引力势能场与筹码中枢脊线（多头承接 vs 空头压盘）'],
  sniperPools: ['热力止损池', '25x / 50x / 100x 多空杠杆强平磁吸带与右侧清算能量直方图'],
  fvgZones: ['FVG 失衡真空带', 'SMC 机构三根 K 线公允价值缺口（未回补流动性真空区与 50% 均衡轴）'],
  sweepMarks: ['扫损靶心', '识别刺破前高/前低后快速收回的长影线扫损雷达冲击波'],
  sniperOrbit: ['AI 狙击轨道', '主图右侧实时投影 ATR 止损、1R 自动保本与对侧止损池目标'],
  vpvr: ['成交量分布', 'VPVR · 可视区间的价位成交量估算'],
  depth: ['盘口热力图', '100 档历史挂量、买卖占比与大单异动追踪'],
  footprint: ['成交足迹', 'Footprint · 实时逐笔成交'],
  volume: ['成交量', 'VOL · 主图下方显示逐根成交量'],
  ma: ['移动平均线', 'MA · 5 / 20 / 60'],
  ema: ['指数移动平均线', 'EMA · 12 / 26'],
  boll: ['布林带', 'BOLL · 20 周期，2 倍标准差'],
  vwap: ['成交量加权均价', 'VWAP · UTC 日内，从已载入首根起估算'],
  donchian: ['唐奇安通道', 'Donchian · 20 周期高低点'],
  macd: ['MACD', '快慢线差值、信号线与柱状差 · 12 / 26 / 9'],
  rsi: ['相对强弱指数', 'RSI · Wilder 14'],
  atr: ['平均真实波幅', 'ATR · Wilder 14'],
  obv: ['能量潮', 'OBV · 从已载入首根开始累计'],
  kdj: ['随机指标', 'KDJ · 9 / 3 / 3'],
  oi: ['持仓量', 'OI · 合约未平仓量'],
  funding: ['资金费率', '币安历史结算费率'],
  cvd: ['主动买卖差', 'CVD · 累计主动成交量差'],
  ratio: ['大户多空比', '币安大户多空持仓比'],
  liquidations: ['实时强平', '币安推送及本地记录，liquidation.lol 补充近期样本，非全量'],
} as const;
export type Study = keyof typeof studies;
export const heatIds: HeatId[] = ['heat','vpvr','depth','footprint'];
export const sniperIds = ['sniperPools','fvgZones','sweepMarks','sniperOrbit'] as const;
export type SniperId = typeof sniperIds[number];
export const flowIds: FlowId[] = ['liquidations','oi','funding','cvd','ratio'];
export const technical = ['ma','ema','boll','vwap','donchian','macd','rsi','atr','obv','kdj'] as const;
export type Technical = typeof technical[number];
export const oscillators: Technical[] = ['macd','rsi','atr','obv','kdj'];
export const groups: [string, readonly Study[]][] = [
  ['主图叠加', ['gravityCloud', ...heatIds, ...sniperIds, 'volume', ...technical.filter(t=>!oscillators.includes(t))]],
  ['合约副图',flowIds], ['技术副图',oscillators],
];
export const presets: Record<string, Study[]> = {
  '清算透视': ['heat','liquidations','oi','funding'],
  '资金动向': ['volume','oi','cvd','ratio'],
  '趋势跟踪': ['volume','ema','boll','macd','rsi'],
  '订单流': ['depth','footprint','vpvr','cvd'],
  '基础看盘': ['volume'],
};
export const isStudy = (id: unknown): id is Study => typeof id === 'string' && Object.hasOwn(studies,id);
export const isPane = (id: Study) => flowIds.includes(id as FlowId) || oscillators.includes(id as Technical);
export function normalize(ids: readonly unknown[]) {
  let panes = 0;
  return [...new Set(ids.filter(isStudy))].filter(id => !isPane(id) || ++panes <= 4);
}
export type StudioSettings = { enabled: Study[] };
export const defaults: StudioSettings = { enabled: presets['清算透视'] };
export const periods: Record<ChartInterval,string> = { '1':'1m','5':'5m','15':'15m','60':'1h','240':'4h',D:'1D' };
export function readStudio(input?: StudioSettings): StudioSettings {
  return {
    enabled: Array.isArray(input?.enabled) ? normalize(input.enabled) : defaults.enabled,
  };
}
