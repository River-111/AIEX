import type { CandleBar } from '@/shared/binance/types';
import type { ChartMark, ChartSnapshot } from '@/shared/layout/chartBridge';
import type { StudioWorkspace } from './ChartStudio';
import { generateDrawings, positionSide, type Drawing, type DrawingCommand } from './drawingModel.ts';
import { periods } from './studyCatalog.ts';

type Context = {
  workspace: Pick<StudioWorkspace, 'id' | 'asset' | 'period'>;
  bars: readonly CandleBar[];
  replay: boolean;
  status: string;
  liveEvent: string;
};

export function chartIdentity({ workspace, bars, replay }: Context) {
  return {
    workspaceId: workspace.id, symbol: workspace.asset.id, period: workspace.period,
    replay, barTime: bars.at(-1)?.time,
  };
}

export function sameChart(ctx: Context, original: Pick<ChartSnapshot, 'workspaceId' | 'symbol' | 'period' | 'replay'> & {barTime?: number}) {
  const now = chartIdentity(ctx);
  return now.workspaceId === original.workspaceId && now.symbol === original.symbol &&
    now.period === original.period && now.replay === original.replay &&
    (!now.replay || now.barTime === original.barTime);
}

export function captureChart(ctx: Context, analyze: boolean): ChartSnapshot | undefined {
  const last = ctx.bars.at(-1);
  if (!last || !Number.isFinite(last.close) || last.close <= 0) return;
  const levels = generateDrawings({ action: 'levels', id: 1 }, ctx.bars);
  return {
    ...chartIdentity(ctx), interval: periods[ctx.workspace.period], lastPrice: last.close,
    barTime: last.time, capturedAt: Date.now(), status: ctx.status, analyze, source: 'local',
    last20: ctx.bars.slice(-20).map(bar => ({ ...bar })),
    support: levels.find(d => d.auto === 'support')?.anchors[0].price,
    resistance: levels.find(d => d.auto === 'resistance')?.anchors[0].price,
  };
}

export function chartDetails(snapshot: ChartSnapshot, drawings: Drawing[], flow: {oi?: number[]; cvd?: number[]} = {}) {
  const result = { ...snapshot };
  const { oi, cvd } = flow;
  const count = snapshot.last20.length;
  if (count > 1 && oi?.length === count && oi[0] > 0 && oi.every(Number.isFinite)) {
    result.oiChangePct = 100 * (oi.at(-1)! / oi[0] - 1);
  }
  if (count > 1 && cvd?.length === count && cvd.every(Number.isFinite)) {
    result.cvdDelta = cvd.at(-1)! - cvd[0];
  }
  result.drawn = [];
  for (const { auto, anchors } of drawings) {
    if (auto === 'support' || auto === 'resistance' || auto === 'longPos' || auto === 'shortPos') {
      result.drawn.push(auto);
    }
    if (auto === 'longPos' || auto === 'shortPos') {
      result.position = { entry: anchors[0].price, target: anchors[1].price, stop: anchors[2].price };
    }
  }
  return result;
}

export function chartMark(ctx: Context, snapshot: ChartSnapshot, mark: ChartMark): DrawingCommand | undefined {
  if (!sameChart(ctx, snapshot) || !ctx.bars.length) return;
  if (typeof mark === 'number') {
    if (Number.isFinite(mark) && mark > 0) return { id: Date.now(), action: 'horizontal', price: mark };
    return;
  }
  const action = mark && positionSide(mark);
  if (!action || ctx.bars.length < 10) return;
  return { id: Date.now(), action, position: { ...mark } };
}

export function checkPrice(ctx: Context, snapshot: ChartSnapshot) {
  if (!sameChart(ctx, snapshot) || ctx.replay || !['snapshot','update'].includes(ctx.liveEvent)) return;
  const price = ctx.bars.at(-1)?.close;
  if (price && price > 0 && Number.isFinite(price)) return price;
}
