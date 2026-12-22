import { create } from 'zustand';
import { useMarketStore } from '@/shared/binance/marketStore';
import { usePaperStore, type Position } from '@/shared/paper-engine/paperStore';
import { useAutoTraderStore } from './autoTraderStore';
import { getReviewFrames, reviewPosition, type PositionReview } from './positionReview';
import { freeRiskStatus, goalStatus } from './tradingGoal';

const INTERVAL = 300_000;
export const lastClosedBar = () => Math.floor(Date.now() / INTERVAL) * INTERVAL - INTERVAL;
export const canObserve = (position: Position) => position.source === 'AI_AGENT' && !position.deploymentId;

export const actionLabels = { HOLD: '继续持有', TRAIL: '收紧止损', REDUCE: '减仓 1/3', EXIT: '反转平仓' };

export type ReviewSnapshot = {
  decision: PositionReview;
  closes: number[];
  initialStop: number;
  price: number;
  time: number;
  executed: boolean;
};

export const usePositionReviews = create<{ byId: Record<string, ReviewSnapshot> }>(() => ({ byId: {} }));

function freshQuote(p: Position) {
  const { tickers, status } = useMarketStore.getState();
  const ticker = tickers[p.symbol];
  if (status !== 'binance-live' || !ticker?.tradeTime || ticker.tradeTime < (p.effectiveAt ?? p.openedAt)
    || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) return;
  const age = Date.now() - ticker.tradeTime;
  if (age >= 0 && age <= 5_000) return ticker;
}

// Observation has no path to the order engine. It can be requested for an older
// AI position without enrolling it in automatic execution.
export async function observePosition(p: Position): Promise<ReviewSnapshot | null> {
  const quote = freshQuote(p);
  if (!canObserve(p) || !quote) return null;
  const book = usePaperStore.getState();
  const initialStop = p.management?.initialStop ?? book.tradeHistory.find(
    r => r.positionId === p.id && r.action.startsWith('OPEN_') && r.timestamp === p.openedAt
  )?.stopLoss ?? (!p.breakevenMoved ? p.stopLoss : undefined);
  if (!initialStop) return null;
  const version = useMarketStore.getState().feedVersion;
  const frames = await getReviewFrames(p.symbol);
  const tick = freshQuote(p);
  if (!tick || !frames || version !== useMarketStore.getState().feedVersion
    || !usePaperStore.getState().positions.includes(p)) return null;
  const decision = reviewPosition(p, tick.lastPrice, initialStop, frames);
  if (!decision || decision.bar !== lastClosedBar() || tick.tradeTime! < decision.bar + INTERVAL) return null;
  return {
    decision, price: tick.lastPrice, initialStop, time: tick.tradeTime!, executed: false,
    closes: frames['5m'].slice(-40).map(c => c.close),
  };
}

const attempted = new Map<string, number>();

async function manage(p: Position, bar: number) {
  const session = useAutoTraderStore.getState();
  const snapshot = await observePosition(p);
  const at = useAutoTraderStore.getState();
  const book = usePaperStore.getState();
  const quote = freshQuote(p);
  if (!snapshot || bar !== snapshot.decision.bar || bar !== lastClosedBar()
    || !at.running || at.startedAt !== session.startedAt || at.config !== session.config
    || !at.config.managePositions || book.aiHalted || !book.positions.includes(p)
    || quote?.tradeTime !== snapshot.time || quote.lastPrice !== snapshot.price) return;

  const risk = at.goalMode ? goalStatus(at.goal, at.config, book) : freeRiskStatus(at.config, book);
  if (risk.reason || (at.goalMode && (at.startedAt ?? 0) < risk.start)) return;
  const { action, reason, stop } = snapshot.decision;
  if (action !== 'HOLD') {
    snapshot.executed = book.managePosition(p.id, { action, reason, bar, price: snapshot.price, stop });
    if (snapshot.executed) {
      if (action === 'EXIT') at.markTraded(p.symbol);
      at.addLog({
        level: 'EXEC', symbol: p.symbol,
        message: `持仓管理 · ${actionLabels[action]}${stop ? '至 ' + stop : ''} · ${reason}`,
      });
    }
  }
  usePositionReviews.setState(s => ({ byId: { ...s.byId, [p.id]: snapshot } }));
}

// No interval of its own, no catch-up. Only a full 5m candle after entry and
// session start is eligible. A failed symbol must never block the other tasks.
export function runPositionReviews() {
  const at = useAutoTraderStore.getState();
  const { positions, aiHalted } = usePaperStore.getState();
  if (!at.running || !at.config.managePositions || aiHalted) return;
  const bar = lastClosedBar();
  const active = positions.filter(p => canObserve(p) && p.management);
  const ids = new Set(active.map(p => p.id));
  for (const id of attempted.keys()) if (!ids.has(id)) attempted.delete(id);
  const { byId } = usePositionReviews.getState();
  if (Object.keys(byId).some(id => !ids.has(id))) {
    usePositionReviews.setState({ byId: Object.fromEntries(Object.entries(byId).filter(([id]) => ids.has(id))) });
  }
  for (const p of active) {
    if (bar < Math.max(p.openedAt, at.startedAt ?? 0)
      || bar <= (p.management?.lastBar ?? 0) || bar <= (attempted.get(p.id) ?? 0) || !freshQuote(p)) continue;
    attempted.set(p.id, bar);
    void manage(p, bar);
  }
}
