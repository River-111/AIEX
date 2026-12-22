import assert from 'node:assert/strict';
import test from 'node:test';
import { ADAPTIVE_PROFILES, decideAdaptive, entryPreview } from './adaptiveDecision.ts';

const book = (price, qty) => [{ price, qty, total: qty }];
const candles = (slope = 0.08) => Array.from({ length: 20 }, (_, i) => {
  const close = 100 + (i - 19) * slope;
  return { time: i * 60, open: close, high: close + 0.05, low: close - 0.05, close, volume: 30 };
});
const sample = {
  candles: candles(), side: 'LONG', confidence: 88, bids: book(99.99, 65), asks: book(100.01, 35),
  lastPrice: 100, rawAtrPct: 0.13, macroWindow: false, lossStreak: 0, remainingRatio: 1,
};
function decide(riskProfile, changes = {}, config = {}) {
  return decideAdaptive({ ...sample, ...changes, config: { riskProfile, maxLeverage: 20, minConfidence: 75, ...config } });
}

test('the preference limits execution, budget and leverage for the same confirmed breakout', () => {
  for (const tier of ['LOW', 'MEDIUM', 'HIGH']) {
    const plan = decide(tier);
    assert.equal(plan.tier, tier);
    assert.equal(plan.riskFactor, ADAPTIVE_PROFILES[tier].riskFactor);
    assert.equal(plan.leverageCap, Math.min(ADAPTIVE_PROFILES[tier].leverageCap, 20));
    assert.equal(decide(tier, {}, { maxLeverage: 3 }).leverageCap, 3);
    assert.equal(decide(tier, {}, { minConfidence: 90 }).tier, null);
  }
  assert.equal(decide('LOW', { confidence: 81 }).tier, null);
  assert.equal(decide('MEDIUM', { confidence: 74 }, { minConfidence: 0 }).tier, null);
});

test('short breakouts mirror long breakouts, and a forming candle cannot confirm a breakout', () => {
  const short = decide('HIGH', { side: 'SHORT', candles: candles(-0.08), bids: book(99.99, 35), asks: book(100.01, 65) });
  assert.equal(short.tier, 'HIGH');
  assert.equal(short.market, '向下突破');
  const forming = candles();
  forming[17].high = 100.1;
  forming[19].high = forming[19].close = 100.3;
  assert.equal(decide('HIGH', { candles: forming, lastPrice: 100.3 }).tier, 'MEDIUM');
  assert.equal(decide('HIGH', { lastPrice: 99.88 }).tier, 'MEDIUM');
});

test('regime changes reweight evidence and adapt exits, not just the caption', () => {
  const trend = decide('HIGH');
  const range = decide('HIGH', { candles: candles(0) });
  const volatile = decide('HIGH', { rawAtrPct: 0.4 });
  assert.equal(range.tier, 'LOW');
  assert.ok(range.weights.book > trend.weights.book);
  assert.ok(volatile.weights.book < range.weights.book);
  for (const p of [range, trend, volatile]) {
    assert.equal(Object.values(p.weights).reduce((a, b) => a + b), 100);
  }
  assert.ok(volatile.stopAtrMultiple > trend.stopAtrMultiple);
  assert.ok(volatile.targetR < trend.targetR);
  const weak = { candles: candles(0), bids: book(99.99, 40), asks: book(100.01, 60) };
  assert.equal(decide('LOW', weak).tier, null);
  assert.equal(decide('LOW', { ...weak, macroWindow: true }).tier, null);
});

test('defensive conditions cap all three profiles and never relax a lower user cap', () => {
  for (const tier of ['LOW', 'MEDIUM', 'HIGH']) {
    for (const patch of [{ lossStreak: 2 }, { remainingRatio: 0.25 }, { macroWindow: true }, { rawAtrPct: 0.35 }]) {
      const plan = decide(tier, patch);
      assert.equal(plan.tier, 'LOW');
      assert.equal(plan.riskFactor, 0.25);
      assert.equal(plan.leverageCap, 4);
      assert.equal(decide(tier, patch, { maxLeverage: 2 }).leverageCap, 2);
    }
  }
});

test('preview matches the live allowance in goal mode and during protective reductions', () => {
  const config = { riskProfile: 'MEDIUM', dynamicManagement: true, minConfidence: 70, maxLeverage: 20 };
  const status = { budget: 10, cap: 50, remaining: 50, lossStreak: 0, reserved: 0 };
  assert.equal(entryPreview(config, status, false).budget, 7.5);
  for (const [patch, macro] of [[{}, true], [{ lossStreak: 2 }, false], [{ remaining: 12 }, false]]) {
    const limits = entryPreview(config, { ...status, ...patch }, macro);
    assert.equal(limits.budget, 2.5);
    assert.equal(limits.leverageCap, 4);
    assert.match(limits.note, /减额/);
  }
  assert.equal(entryPreview(config, { ...status, lossStreak: 3 }, false).budget, 0);
  assert.equal(entryPreview(config, { ...status, remaining: 5 }, false).budget, 0);
  assert.equal(entryPreview({ ...config, dynamicManagement: false }, status, true).budget, 10);
});

test('stop conditions, opposing evidence and incomplete inputs cannot authorize an order', () => {
  for (const changes of [
    { lossStreak: 3 }, { remainingRatio: 0.1 }, { rawAtrPct: 1 }, { confidence: 68 },
    { candles: candles(-0.08) }, { bids: book(99.99, 1) }, { asks: book(100.5, 35) },
    { asks: book(99, 35) }, { asks: [] }, { bids: [] }, { candles: candles().slice(1) },
    { rawAtrPct: 0 }, { lastPrice: NaN }, { remainingRatio: NaN }, { confidence: Infinity },
  ]) {
    const plan = decide('HIGH', changes);
    assert.equal(plan.tier, null);
    assert.equal(plan.riskFactor, 0);
    assert.equal(plan.leverageCap, 0);
    assert.ok(plan.reason);
  }
});
