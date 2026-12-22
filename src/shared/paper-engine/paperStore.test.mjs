import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('./paperStore.ts', import.meta.url))],
  platform: 'node', bundle: true, write: false,
});
const loadStore = new Function('module', 'exports', 'require', 'window', outputFiles[0].text);

// A fresh store with private, in-memory persistence for every scenario.
function account(initial) {
  const mod = { exports: {} };
  const getItem = () => initial ? JSON.stringify({ state: initial, version: 0 }) : null;
  loadStore(mod, mod.exports, createRequire(import.meta.url), { localStorage: { getItem, setItem() {} } });
  return mod.exports.usePaperStore.getState;
}

const symbol = 'SOLUSDT';
const order = {
  symbol, side: 'SHORT', type: 'MARKET', leverage: 5, size: 435.04, executionPrice: 55.27,
  partialTpPrice: 54.636, stopLoss: 55.904, takeProfit: 53.875,
};

test('a recovered wick closes half once, then breakeven only applies to subsequent trades', () => {
  const state = account();
  state().placeOrder(order, 1000);
  const tick = state().onPriceTick;
  tick(symbol, 54.61, 999);
  tick(symbol, 54.61, NaN);
  tick('BTCUSDT', 54.61, 1100);
  assert.equal(state().positions[0].size, 435.04);
  tick(symbol, 54.63, 1200);
  tick(symbol, 54.61, 1200);
  tick(symbol, 55.27, 1199);
  tick(symbol, 55.02, 1300);
  const [remaining] = state().positions;
  assert.equal(remaining.size, 217.52);
  assert.equal(remaining.stopLoss, 55.204);
  assert.equal(remaining.breakevenInfo.triggeredAt, 1200);
  assert.equal(state().tradeHistory.length, 2);
  assert.equal(state().tradeHistory[0].timestamp, 1200);
  assert.equal(state().tradeHistory[0].realizedPnl, 127.2601);
  tick(symbol, 55.21, 1400);
  assert.equal(state().positions.length, 0);
  assert.equal(state().tradeHistory[0].timestamp, 1400);
  assert.match(state().tradeHistory[0].note, /保本止损/);
});

test('a limit cannot be filled before creation and its exits use trade time, including within the same millisecond', () => {
  const state = account();
  state().placeOrder({ ...order, side: 'LONG', type: 'LIMIT', takeProfit: 57, stopLoss: 54, partialTpPrice: 56 });
  const { createdAt } = state().openOrders[0];
  const tick = state().onPriceTick;
  tick(symbol, 54.5, createdAt - 1);
  assert.equal(state().openOrders.length, 1);
  tick(symbol, 55.27, createdAt + 1);
  assert.equal(state().openOrders.length, 0);
  assert.equal(state().positions[0].openedAt, createdAt + 1);
  tick(symbol, 56, createdAt + 2);
  tick(symbol, 57, createdAt + 2);
  assert.deepEqual(state().tradeHistory.map(t => [t.action, t.timestamp - createdAt]), [
    ['CLOSE_LONG', 2], ['PARTIAL_CLOSE_LONG', 2], ['OPEN_LONG', 1],
  ]);
});

test('old trades cannot change a newer merged position, including a restored legacy account', () => {
  const state = account();
  state().placeOrder(order, 1000);
  state().placeOrder(order, 2000);
  const { effectiveAt, ...legacy } = state().positions[0];
  assert.equal(effectiveAt, 2000);
  const restored = account({ positions: [legacy], tradeHistory: state().tradeHistory });
  for (const read of [state, restored]) {
    read().onPriceTick(symbol, 54.63, 1500);
    assert.equal(read().positions[0].size, 870.08);
    assert.equal(read().positions[0].openedAt, 1000);
    read().onPriceTick(symbol, 54.636, 2100);
    assert.equal(read().positions[0].size, 435.04);
  }
});

test('an older limit cannot merge into a newer position during recovery and untimed ticks remain supported', () => {
  const state = account();
  state().placeOrder({ ...order, type: 'LIMIT' });
  const { createdAt } = state().openOrders[0];
  state().placeOrder(order, createdAt + 2);
  state().onPriceTick(symbol, 55.3, createdAt + 1);
  assert.equal(state().openOrders.length, 1);
  assert.equal(state().positions[0].size, 435.04);
  state().onPriceTick(symbol, 55.3, createdAt + 3);
  assert.equal(state().positions[0].size, 870.08);
  state().onPriceTick(symbol, 53.87);
  assert.equal(state().positions.length, 0);
  assert.equal(state().tradeHistory.length, 3);
});

test('spot funds are isolated, reject stale prices and overselling, and reset independently of fills',()=>{
  const state=account();
  const buy={symbol:'BTCUSDT',price:50000,side:'buy',size:0.1};
  const now=Date.now();
  const margin=state().availableBalance;
  assert.ok(state().tradeSpot(buy,now-16000));
  assert.ok(state().tradeSpot({...buy,size:1},now));
  assert.equal(state().tradeSpot(buy,now),null);
  assert.equal(state().spot.cash,5000);
  assert.equal(state().spot.balances.BTCUSDT,0.1);
  assert.ok(state().tradeSpot({...buy,side:'sell',size:0.2},now));
  assert.equal(state().tradeSpot({...buy,side:'sell',price:51000},now),null);
  assert.equal(state().spot.cash,10100);
  assert.equal(state().spot.balances.BTCUSDT,0);
  assert.equal(state().spot.fills.length,2);
  assert.equal(state().availableBalance,margin);
  state().resetDemoAccount();
  assert.equal(state().spot.cash,10000);
  assert.equal(state().spot.fills.length,0);
});

test('expired goal limits cannot fill while the runner is asleep', () => {
  const state = account();
  const deadline = Date.now() + 5000;
  state().placeOrder({ ...order, source: 'AI_AGENT', type: 'LIMIT', goalExpiresAt: deadline });
  state().onPriceTick(symbol, 55.28, deadline);
  assert.equal(state().positions.length, 0);
  assert.equal(state().openOrders[0].goalExpiresAt, deadline);
});

test('manual and deployed positions stay separate and fills retain strategy attribution', () => {
  const state = account();
  const ai = { ...order, size: 1, source: 'AI_AGENT', strategyName: 'EMA', deploymentId: 'A' };
  state().placeOrder({ ...order, size: 1 });
  state().placeOrder(ai);
  state().placeOrder({ ...ai, deploymentId: 'B', type: 'LIMIT' });
  state().onPriceTick(symbol, order.executionPrice);
  assert.equal(state().positions.length, 3);
  const b = state().positions.find(p => p.deploymentId === 'B');
  state().partialCloseAndBreakeven(b.id, 55);
  state().closePosition(b.id, 55);
  const fills = state().tradeHistory.filter(t => t.positionId === b.id);
  assert.equal(fills.length, 3);
  assert.ok(fills.every(t => t.deploymentId === 'B' && t.strategyName === 'EMA'));
  assert.equal(state().positions.length, 2);
});

test('emergency halt blocks both AI order types and leaves manual orders available', () => {
  const state = account({ aiHalted: true });
  for (const type of ['LIMIT', 'MARKET']) {
    assert.equal(state().placeOrder({ ...order, type, source: 'AI_AGENT' }).ok, false);
  }
  assert.equal(state().placeOrder(order).ok, true);
});

const btcShort = {
  symbol: 'BTCUSDT', side: 'SHORT', type: 'MARKET', size: 0.54, leverage: 5,
  source: 'AI_AGENT', executionPrice: 44480.7, stopLoss: 44991.1,
  aiDecision: { sizing: { method: 'risk', riskBudgetUsd: 300 } },
};

test('first crossing uses the actual print and leaves pre-existing history unchanged', () => {
  const old = { id: 'closed', timestamp: 1, price: 46886, realizedPnl: -1323.53 };
  const state = account({ tradeHistory: [old] });
  state().placeOrder(btcShort, 100);
  state().onPriceTick('BTCUSDT', 44990, 101);
  state().onPriceTick('BTCUSDT', 44991.2, 102);
  state().onPriceTick('BTCUSDT', 46886, 103);
  const [exit] = state().tradeHistory;
  assert.equal(exit.timestamp, 102);
  assert.equal(exit.price, 44991.2);
  assert.match(exit.note, /止损/);
  assert.ok(exit.realizedPnl >= -300);
  assert.equal(exit.riskWarning, undefined);
  assert.deepEqual(state().tradeHistory.at(-1), old);
});

test('a genuine gap shows the full overrun including both fees, without clipping PnL', () => {
  const state = account();
  state().placeOrder(btcShort, 100);
  state().onPriceTick('BTCUSDT', 46886, 101);
  const [exit] = state().tradeHistory;
  assert.equal(exit.realizedPnl.toFixed(2), '-1323.53');
  assert.match(exit.riskWarning, /超出预算 1023.53.*44991.1.*46886/);
  assert.ok(state().lastToast.message.includes(exit.riskWarning));
});

const bar = () => Math.floor(Date.now() / 300000) * 300000 - 300000;
const managed = { ...order, source: 'AI_AGENT', size: 6, management: { initialStop: order.stopLoss } };

test('only explicitly authorized standalone AI orders retain management through fills', () => {
  for (const extra of [{ source: 'MANUAL' }, { deploymentId: 'strategy' }, { management: undefined }]) {
    const read = account();
    read().placeOrder({ ...managed, ...extra }, 1000);
    const [pos] = read().positions;
    assert.equal(pos.management, undefined);
    assert.equal(read().managePosition(pos.id, { action: 'EXIT', price: 55, bar: bar() }), false);
  }
  const read = account();
  read().placeOrder({ ...managed, type: 'LIMIT' });
  read().onPriceTick(symbol, 55.28);
  const [pos] = read().positions;
  assert.deepEqual(pos.management, managed.management);
  read().placeOrder(managed);
  assert.equal(read().positions[0].management, undefined);
});

test('a management reduction charges proportional fees and leaves the original 1R trigger intact', () => {
  const read = account();
  const start = read().availableBalance;
  read().placeOrder(managed, 1000);
  const [pos] = read().positions;
  const reduce = { action: 'REDUCE', bar: bar(), price: 55.5, reason: '短周期反向' };
  assert.equal(read().managePosition(pos.id, reduce), true);
  assert.equal(read().positions[0].size, 4);
  assert.ok(Math.abs(read().positions[0].margin - pos.margin * 2 / 3) < 1e-8);
  assert.equal(read().positions[0].stopLoss, pos.stopLoss);
  assert.equal(read().positions[0].breakevenMoved, undefined);
  assert.equal(read().tradeHistory[0].managementAction, 'REDUCE');
  assert.equal(read().tradeHistory[0].size, 2);
  assert.equal(read().managePosition(pos.id, { ...reduce, action: 'EXIT' }), false);
  const restored = account({ positions: [{ ...read().positions[0], management: {
    ...read().positions[0].management, lastBar: bar() - 300000,
  } }] });
  assert.equal(restored().managePosition(pos.id, reduce), false);
  read().onPriceTick(symbol, 54.63);
  assert.equal(read().positions[0].size, 2);
  assert.equal(read().positions[0].breakevenMoved, true);
  read().onPriceTick(symbol, 55.21);
  assert.equal(read().positions.length, 0);
  const net = read().tradeHistory.reduce((sum, r) => sum + (r.realizedPnl ?? 0), 0);
  assert.ok(Math.abs(read().availableBalance - start - net) < 0.0001);
});

test('a trail never widens protection or fires twice, including a later breakeven event', () => {
  const read = account();
  read().placeOrder(managed, 1000);
  const [pos] = read().positions;
  const trail = { action: 'TRAIL', price: 54.8, reason: '趋势延续', bar: bar() };
  for (const stop of [56, 54.8, NaN, 0]) assert.equal(read().managePosition(pos.id, { ...trail, stop }), false);
  assert.equal(read().managePosition(pos.id, { ...trail, stop: 55.1 }), true);
  assert.equal(read().managePosition(pos.id, { ...trail, stop: 55 }), false);
  read().onPriceTick(symbol, 54.63);
  assert.equal(read().positions[0].stopLoss, 55.1);
  read().onPriceTick(symbol, 55.11);
  assert.match(read().tradeHistory[0].note, /移动止损/);
});

test('confirmed manual reduction keeps protection and does not clamp to the automatic range',()=>{
  const state=account();
  state().placeOrder({...order,size:10,source:'MANUAL'});
  const p=state().positions[0];
  state().partialCloseAndBreakeven(p.id,55,0.1,Date.now(),true);
  const after=state().positions[0];
  assert.equal(after.size,9);
  assert.equal(after.stopLoss,p.stopLoss);
  assert.equal(after.partialTpTaken,p.partialTpTaken);
  assert.equal(after.takeProfit,p.takeProfit);
});
