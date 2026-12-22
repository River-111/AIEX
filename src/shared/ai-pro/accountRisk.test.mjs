import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

// Run the same policy bridge, stores and deployment execution used by App.
const bundle = buildSync({
  stdin: {
    contents: `
      export { useAiProStore } from './aiProStore';
      export { executeDeploymentSignal } from './aiProExecution';
      export { useMarketStore } from '../binance/marketStore';
      export { usePaperStore } from '../paper-engine/paperStore';
      export { dailyNet } from '../paper-engine/accountRisk';
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  define: { 'import.meta.hot': 'undefined' },
  platform: 'node', bundle: true, write: false,
}).outputFiles[0].text;

const symbol = 'BTCUSDT';
const order = { symbol, side: 'LONG', type: 'MARKET', size: 0.01, executionPrice: 60000, leverage: 5 };
function fixture(data = new Map()) {
  const localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, value) => data.set(k, value) };
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', 'window', 'localStorage', bundle)(
    mod, mod.exports, createRequire(import.meta.url), Object.assign(new EventTarget(), { localStorage }), localStorage,
  );
  const { useAiProStore, useMarketStore, usePaperStore, executeDeploymentSignal, dailyNet } = mod.exports;
  useMarketStore.setState({ tickers: { [symbol]: { lastPrice: 60000 } } });
  const ai = useAiProStore.getState;
  const book = usePaperStore.getState;
  const add = (name, amount, direction = 'AI_TO_SUB') => {
    const { id } = ai().createSubAccount(name, true);
    assert.ok(id);
    if (amount) assert.ok(ai().transferFunds(direction, id, amount).ok);
    return id;
  };
  const sub = id => book().subAccounts.find(a => a.id === id);
  const deploy = id => {
    const strategy = ai().strategies[0];
    return ai().deployStrategy({
      strategyId: strategy.id, approvedVersion: strategy.version, mode: 'PAPER', durationHours: 8,
      subAccountId: id, budgetUsd: 600, maxLeverage: 5, stopLossPct: 2, maxDailyLossUsd: 200,
    });
  };
  return { ai, book, add, sub, data, deploy, execute: executeDeploymentSignal, market: useMarketStore, dailyNet };
}

test('legacy demo money and activity are excluded, real identities and paper balances survive', () => {
  const fresh = fixture();
  assert.equal(fresh.book().subAccounts.length, 0);
  assert.equal(fresh.ai().deployments.length, 0);
  assert.equal(fresh.ai().auditLogs.length, 0);
  const data = new Map();
  const seed = (k, state) => data.set(k, JSON.stringify({ state, version: 0 }));
  seed('ai-futures-paper-account-v1', { availableBalance: 777, mainBalance: 123 });
  seed('aiex-v2-ai-pro-v1', {
    mainAccountBalance: 83000,
    subAccounts: [{ id: 'sub-ai-01', balanceUsd: 12000 }, { id: 'mine', name: '自建', allowFutures: true, balanceUsd: 999 }],
    deployments: [{ id: 'dep-paper-default' }, { id: 'mine-dep', subAccountId: 'mine', status: 'RUNNING', paperRule: {} }],
    auditLogs: [{ id: 'log-init-1' }],
  });
  const { ai, book, sub } = fixture(data);
  assert.equal(book().mainBalance, 123);
  assert.equal(book().availableBalance, 777);
  assert.equal(book().subAccounts.length, 1);
  assert.equal(sub('mine').balanceUsd, 0);
  assert.equal(sub('mine').allowFutures, true);
  assert.deepEqual(ai().deployments.map(d => d.status), ['PAUSED']);
  assert.deepEqual(ai().auditLogs, []);
});

test('transfers, manual fills, limit reserves and partial exits stay in their own wallets across reloads', () => {
  const { ai, book, sub, add, data } = fixture();
  const a = add('一', 500);
  const b = add('二', 800, 'MAIN_TO_SUB');
  assert.equal(ai().createSubAccount(' 一 ', true).ok, false);
  assert.equal(book().availableBalance, 99500);
  assert.equal(book().mainBalance, 499200);
  assert.equal(book().aiCapitalBase, 100800);
  assert.ok(book().placeOrder({ ...order, subAccountId: a }).ok);
  assert.ok(book().placeOrder({ ...order, subAccountId: b, type: 'LIMIT' }).ok);
  assert.equal(sub(b).balanceUsd, 680);
  assert.equal(ai().transferFunds('SUB_TO_MAIN', b, 700).ok, false);
  book().cancelOrder(book().openOrders[0].id);
  assert.equal(sub(b).balanceUsd, 800);
  assert.ok(book().placeOrder({ ...order, subAccountId: b, type: 'LIMIT' }).ok);
  book().onPriceTick(symbol, 60000);
  assert.equal(sub(b).balanceUsd, 679.88);
  assert.equal(sub(a).balanceUsd, 379.7);
  assert.equal(book().positions.length, 2);
  const pos = book().positions.find(p => p.subAccountId === a);
  book().partialCloseAndBreakeven(pos.id, 61000);
  book().closePosition(pos.id, 62000);
  assert.equal(sub(a).realizedPnlUsd, 14.3925);
  assert.equal(sub(a).balanceUsd, 514.3925);
  assert.equal(sub(b).balanceUsd, 679.88);
  assert.equal(book().dailySettlement.net, 14.3925);
  assert.ok(ai().transferFunds('SUB_TO_AI', a, 100).ok);
  assert.ok(ai().transferFunds('SUB_TO_MAIN', b, 100).ok);
  const restored = fixture(data);
  assert.equal(restored.book().availableBalance, 99600);
  assert.equal(restored.book().mainBalance, 499300);
  assert.equal(restored.book().aiCapitalBase, 100700);
  assert.equal(restored.sub(a).balanceUsd, 414.3925);
  assert.equal(restored.sub(b).balanceUsd, 579.88);
  assert.equal(restored.book().positions[0].subAccountId, b);
  assert.equal(restored.book().transfers.length, 4);
  assert.equal(restored.ai().auditLogs.filter(l => l.category === 'TRANSFER' && l.summary.includes('→')).length, 4);
});

test('all futures entries use live permissions and limits, only AI entries use the whitelist', () => {
  const { ai, book, add, sub } = fixture();
  const id = add('授权', 500);
  const send = patch => book().placeOrder({ ...order, subAccountId: id, ...patch });
  assert.match(send({ size: 0.1 }).error, /名义金额/);
  assert.match(send({ leverage: 16 }).error, /杠杆/);
  assert.match(send({ executionPrice: 57000 }).error, /偏离/);
  assert.match(send({ symbol: 'MISSINGUSDT' }).error, /行情/);
  assert.equal(sub(id).balanceUsd, 500);
  const limit = { source: 'AI_AGENT', type: 'LIMIT' };
  assert.ok(send(limit).ok);
  ai().toggleWhitelistSymbol(symbol);
  book().onPriceTick(symbol, 60000);
  assert.equal(book().openOrders.length, 0);
  assert.equal(book().positions.length, 0);
  assert.equal(sub(id).balanceUsd, 500);
  assert.match(send(limit).error, /白名单/);
  assert.match(ai().auditLogs[0].detail, /白名单/);
  assert.ok(send({}).ok);
  ai().setSubFutures(id, false);
  assert.match(send({}).error, /子账户/);
  ai().updatePermissions({ allowFuturesTrading: false });
  assert.match(book().placeOrder(order).error, /关闭合约/);
  book().closePosition(book().positions[0].id, 60000);
  assert.equal(sub(id).balanceUsd, 499.4);
});

test('daily realized loss spans wallets and spot, permits exits, and rolls over at UTC midnight', () => {
  const { ai, book, add, data, dailyNet } = fixture();
  const id = add('独立', 500);
  ai().updateGuardrails({ maxDailyLossUsd: 50 });
  const spot = (side, price) => book().tradeSpot({ side, symbol, size: 0.01, price }, Date.now());
  assert.match(spot('buy', 600000), /名义金额/);
  assert.equal(spot('buy', 60000), null);
  assert.ok(book().placeOrder({ ...order, subAccountId: id }).ok);
  book().closePosition(book().positions[0].id, 57000);
  assert.equal(spot('sell', 58000), null);
  assert.equal(book().dailySettlement.net, -50.585);
  assert.match(book().placeOrder(order).error, /亏损上限/);
  assert.match(spot('buy', 60000), /亏损上限/);
  assert.match(fixture(data).book().placeOrder(order).error, /亏损上限/);
  assert.equal(dailyNet(book().dailySettlement, Date.now() + 86400000), 0);
  ai().updatePermissions({ allowSpotTrading: false });
  assert.match(spot('buy', 60000), /现货买入/);
});

test('manual protection validates direction and precision and takes effect on subsequent ticks', () => {
  const { book } = fixture();
  assert.ok(book().placeOrder(order).ok);
  const id = book().positions[0].id;
  const set = prices => book().setProtection(id, prices, 60000);
  assert.equal(set({ stopLoss: 60010 }).ok, false);
  assert.equal(set({ takeProfit: 61000.123456 }).ok, false);
  assert.ok(set({ takeProfit: 61000 }).ok);
  assert.ok(set({ stopLoss: 58000 }).ok);
  assert.equal(book().positions[0].takeProfit, 61000);
  const at = book().positions[0].effectiveAt;
  book().onPriceTick(symbol, 61000, at - 1);
  assert.equal(book().positions.length, 1);
  book().onPriceTick(symbol, 61000, at);
  assert.equal(book().positions.length, 0);
  assert.match(book().tradeHistory[0].note, /止盈/);
  assert.equal(set({ stopLoss: 59000 }).ok, false);
});

test('approval, fees, strategy exposure and realized PnL all use the bound subaccount exactly once', () => {
  const { ai, book, add, sub, deploy, execute, data } = fixture();
  const id = add('策略', 120);
  assert.match(deploy(id).error, /余额/);
  ai().transferFunds('AI_TO_SUB', id, 380);
  ai().updateGuardrails({ maxConcurrentStrategies: 1 });
  const result = deploy(id);
  assert.ok(result.ok, result.error);
  const dep = ai().deployments[0];
  assert.match(deploy(id).error, /上限/);
  assert.equal(book().placeOrder({ ...order, source: 'AI_AGENT', deploymentId: dep.id }).ok, false);
  assert.ok(execute(dep.id, 'LONG').ok);
  const pos = book().positions[0];
  assert.equal(pos.subAccountId, id);
  assert.equal(book().availableBalance, 99500);
  assert.equal(sub(id).balanceUsd, 379.7);
  assert.equal(book().setProtection(pos.id, { stopLoss: 57000 }, 60000).ok, false);
  book().onPriceTick(symbol, 58800);
  assert.equal(book().positions.length, 0);
  assert.equal(sub(id).realizedPnlUsd, -12.594);
  assert.equal(sub(id).balanceUsd, 487.406);
  assert.equal(ai().deployments[0].pnlUsd, -12.594);
  const restored = fixture(data);
  assert.equal(restored.ai().deployments[0].pnlUsd, -12.594);
  assert.equal(restored.sub(id).realizedPnlUsd, -12.594);
  restored.book().resetDemoAccount();
  assert.equal(restored.sub(id).balanceUsd, 0);
  assert.deepEqual(restored.ai().deployments, []);
  assert.equal(restored.book().dailySettlement.net, 0);
});

test('AI halt cancels pending entries, preserves manual trades and never settles at a made-up offline price', () => {
  const { ai, book, market, data } = fixture();
  const auto = { ...order, source: 'AI_AGENT' };
  assert.ok(book().placeOrder(order).ok);
  assert.ok(book().placeOrder(auto).ok);
  assert.ok(book().placeOrder({ ...auto, type: 'LIMIT' }).ok);
  market.setState({ tickers: {} });
  ai().triggerKillSwitch();
  assert.equal(book().positions.length, 2);
  assert.equal(book().openOrders.length, 0);
  assert.equal(book().tradeHistory.length, 2);
  assert.match(book().placeOrder(auto).error, /熔断/);
  const restored = fixture(data);
  restored.book().onPriceTick(symbol, 59000);
  assert.deepEqual(restored.book().positions.map(p => p.source), ['MANUAL']);
  assert.equal(restored.book().tradeHistory[0].price, 59000);
  assert.match(restored.book().tradeHistory[0].note, /熔断/);
});

test('cash equities settle in USD at the last reported price, including across a weekend', () => {
  const { book, data } = fixture();
  const quoteTime = Date.now() - 3 * 86400000;
  const trade = (side, size, price) =>
    book().tradeStock({ symbol: 'NVDA', side, size, price }, quoteTime, Date.now());
  assert.equal(trade('buy', 2, 145), null);
  assert.equal(trade('buy', 3, 155), null);
  assert.equal(book().stock.cost.NVDA, 755);
  assert.equal(book().stock.balances.NVDA, 5);
  assert.equal(book().stock.cash, 9245);
  assert.equal(book().stock.fills[0].quotedAt, quoteTime);
  assert.equal(trade('sell', 3, 160), null);
  assert.equal(book().stock.cost.NVDA, 302);
  assert.equal(book().stock.fills[0].realizedPnl, 27);
  assert.equal(book().dailySettlement.net, 27);
  assert.equal(book().stock.cash, 9725);
  assert.equal(book().availableBalance, 100000);
  assert.equal(book().spot.cash, 10000);
  assert.equal(book().tradeHistory.length, 0);
  const restored = fixture(data).book;
  assert.deepEqual(restored().stock, book().stock);
  assert.equal(restored().tradeStock({ symbol: 'NVDA', side: 'sell', size: 2, price: 141 }, quoteTime, Date.now()), null);
  assert.equal(restored().stock.balances.NVDA, 0);
  assert.equal(restored().stock.cost.NVDA, undefined);
  assert.equal(restored().stock.cash, 10007);
  assert.equal(restored().dailySettlement.net, 7);
  restored().resetDemoAccount();
  assert.deepEqual(restored().stock, { cash: 10000, balances: {}, cost: {}, fills: [] });
});

test('stock rejects invalid instruments, fractional shares, stale quotes, overdrafts and short sales', () => {
  const { ai, book } = fixture();
  ai().updateGuardrails({ maxSingleOrderUsd: 20000 });
  const before = book().stock;
  const now = Date.now();
  const buy = { symbol: 'AAPL', side: 'buy', size: 1, price: 220 };
  const trade = (patch, time = now, received = now) => book().tradeStock({ ...buy, ...patch }, time, received);
  for (const patch of [
    { symbol: 'BTCUSDT' }, { symbol: 'UNKNOWN' }, { side: 'sell' }, { size: 1.5 }, { size: -1 }, { size: NaN },
    { size: 50 }, { price: 0 }, { price: Infinity }, { price: NaN },
  ]) assert.ok(trade(patch));
  assert.match(trade({}, now - 8 * 86400000), /过期/);
  assert.match(trade({}, now - 300000, now - 180000), /过期/);
  assert.match(trade({}, now + 10000), /过期/);
  assert.match(trade({}, now, NaN), /过期/);
  assert.equal(book().stock, before);
  assert.equal(book().dailySettlement.net, 0);
});

test('stock and spot buy switches are independent, notional and daily limits apply across markets', () => {
  const { ai, book } = fixture();
  const equity = (side, price) => book().tradeStock(
    { symbol: 'MSFT', side, size: 2, price }, Date.now(), Date.now());
  const spot = side => book().tradeSpot({ symbol, side, size: 0.01, price: 60000 }, Date.now());
  ai().updateGuardrails({ maxSingleOrderUsd: 800, maxDailyLossUsd: 50 });
  assert.match(equity('buy', 401), /名义金额/);
  ai().updatePermissions({ allowStockTrading: false });
  assert.match(equity('buy', 400), /股票买入/);
  assert.equal(spot('buy'), null);
  ai().updatePermissions({ allowStockTrading: true, allowSpotTrading: false });
  assert.equal(equity('buy', 400), null);
  assert.match(spot('buy'), /现货买入/);
  ai().updatePermissions({ allowStockTrading: false });
  assert.equal(equity('sell', 370), null);
  assert.equal(book().dailySettlement.net, -60);
  assert.equal(spot('sell'), null);
  ai().updatePermissions({ allowStockTrading: true, allowSpotTrading: true });
  assert.match(equity('buy', 370), /亏损上限/);
  assert.match(spot('buy'), /亏损上限/);
  assert.match(book().placeOrder(order).error, /亏损上限/);
});

test('existing spot balances and permissions survive migration to stock support', () => {
  const data = new Map();
  const seed = (key, state) => data.set(key, JSON.stringify({ state, version: 0 }));
  seed('ai-futures-paper-account-v1', {
    spot: { cash: 9500, balances: { BTCUSDT: 0.01 }, cost: { BTCUSDT: 500 }, fills: [] },
  });
  seed('aiex-v2-ai-pro-v1', { permissions: { allowSpotTrading: false } });
  const { ai, book } = fixture(data);
  assert.equal(ai().permissions.allowSpotTrading, false);
  assert.equal(ai().permissions.allowStockTrading, true);
  assert.equal(book().spot.cash, 9500);
  assert.equal(book().stock.cash, 10000);
  assert.equal(book().tradeSpot({ symbol, size: 0.01, side: 'sell', price: 50500 }, Date.now()), null);
  assert.equal(book().dailySettlement.net, 5);
  assert.equal(book().stock.cash, 10000);
});

test('paper deployment does not accept a real exchange order', () => {
  const { ai, book, add } = fixture();
  const strategy = ai().strategies[0];
  const result = ai().deployStrategy({
    strategyId: strategy.id, approvedVersion: strategy.version, mode: 'LIVE', durationHours: 8,
    subAccountId: add('模拟账户', 500), budgetUsd: 600, maxLeverage: 5, stopLossPct: 2, maxDailyLossUsd: 200,
  });
  assert.match(result.error, /模拟引擎禁止实盘/);
  assert.equal(ai().deployments.length, 0);
  assert.equal(book().positions.length, 0);
});
