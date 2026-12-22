import type { Position } from '@/shared/paper-engine/paperStore';
import type { CandleBar } from '@/shared/binance/types';
import { reviewPosition } from './positionReview';

// Synthetic, independent examples. Same decision function as live observation,
// no stores, account, network or order submission.
function candles(end: number, step: number, minutes: number): CandleBar[] {
  const value = (i: number) => end + i * step + Math.sin(i * 1.3) * 4 + Math.sin(i * 0.51) * 5 + Math.sin(i * 2.8) * 2;
  return Array.from({ length: 60 }, (_, i) => {
    const open = value(i - 60);
    const close = value(i - 59);
    return {
      time: (14400 - (60 - i) * minutes) * 60, open, close, volume: 10,
      high: Math.max(open, close) + 2, low: Math.min(open, close) - 2,
    };
  });
}

function scenario(label: string, price: number, short: number, long: number) {
  const initialStop = 3160;
  const partialTpTaken = price >= 3240;
  const position: Position = {
    id: 'illustration', symbol: 'ETHUSDT', side: 'LONG', entryPrice: 3200,
    stopLoss: partialTpTaken ? 3203.84 : initialStop, takeProfit: 3296, partialTpPrice: 3240, partialTpTaken,
    size: partialTpTaken ? 0.5 : 1, leverage: 5, source: 'AI_AGENT', margin: partialTpTaken ? 320 : 640, openedAt: 0,
  };
  const frames = {
    '5m': candles(price - 1, short, 5), '15m': candles(price - 1, short, 15),
    '1h': candles(price - 1, long, 60), '4h': candles(price - 1, long, 240),
  };
  const decision = reviewPosition(position, price, initialStop, frames)!;
  return {
    label, position,
    snapshot: { decision, price, initialStop, time: 0, executed: false, closes: frames['5m'].slice(-40).map(c => c.close) },
  };
}

export const previewScenarios = [
  scenario('震荡', 3206, 0, 0), scenario('走强', 3258, 1.65, 2),
  scenario('转弱', 3208, -1.25, 1.35), scenario('反转', 3174, -1.65, -1.8),
];
