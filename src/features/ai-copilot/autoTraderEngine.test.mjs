import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

// Exercise the actual stores, public REST gateway, model request/response, runner
// and paper fills. Only network responses, storage and time are supplied here.
const bundle = buildSync({
  stdin: {
    contents: `
      export { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore'
      export { runAutoTraderTick } from './autoTraderEngine'
      export { previewScenarios } from './positionPreview'
      export { observePosition } from './positionManager'
      export { useAutoTraderStore } from './autoTraderStore'
      export { useMarketStore } from '@/shared/binance/marketStore'
      export { useDeepSeekStore } from '@/shared/llm/deepseekStore'
      export { useNewsStore } from '@/shared/news-feed/newsStore'
      export { usePaperStore } from '@/shared/paper-engine/paperStore'
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  platform: 'node', bundle: true, write: false,
}).outputFiles[0].text;

const symbol = 'ETHUSDT';
function fixture({ model = false, config = {} } = {}) {
  const clock = { now: Date.parse('2026-12-15T11:00:10Z') };
  const prompts = [];
  const calls = [];
  const input = {
    depth: () => ({ T: clock.now, bids: [['99.99', '7']], asks: [['100.01', '3']] }),
    price: () => ({ symbol, price: '100', time: clock.now }),
    // Rising closes ending at 100. Each true range is 0.25, so ATR14 is
    // 0.25%, the swing reference 1.05%, and MA5/MA20 are 99.75/98.8125.
    klines: () => Array.from({ length: 30 }, (_, i) => {
      const close = 100 - (29 - i) / 8;
      return [(Math.floor(clock.now / 60000) - 29 + i) * 60000, close, close + 0.125, close - 0.125, close, 100];
    }),
    reply: () => ({ action: 'LONG', confidence: 92, suggestedLeverage: 15, headline: '模拟信号' }),
  };
  async function fetch(url, options) {
    if (url.startsWith('/proxy-gnews')) return new Response('fixture');
    if (url.startsWith('/proxy-') && !url.startsWith('/proxy-deepseek')) return new Response('', { status: 503 });
    if (url === '/proxy-deepseek/chat/completions') {
      prompts.push(JSON.parse(options.body).messages.find(m => m.role === 'user').content);
      const content = JSON.stringify(await input.reply());
      return Response.json({ choices: [{ message: { content } }] });
    }
    const { pathname, searchParams } = new URL(url, 'https://test.invalid');
    const endpoint = pathname.split('/').at(-1);
    calls.push([endpoint, searchParams.get('symbol'), searchParams.get('interval')]);
    return Response.json(await input[endpoint](searchParams.get('interval'), searchParams.get('symbol')));
  }
  const localStorage = { getItem: () => null, setItem() {} };
  const browser = {
    DOMParser: class {
      parseFromString() {
        const item = { title: 'ETH ETF 批准', source: 'Reuters', link: '', pubDate: new Date(clock.now).toISOString() };
        return { querySelectorAll: () => [{ querySelector: name => ({ textContent: item[name] }) }] };
      }
    },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now; }
    },
    localStorage, sessionStorage: localStorage, navigator: { onLine: true },
    fetch, window: Object.assign(new EventTarget(), { localStorage }),
    document: Object.assign(new EventTarget(), { hidden: false }),
  };
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(browser), bundle)(
    mod, mod.exports, createRequire(import.meta.url), ...Object.values(browser),
  );
  const { useMarketStore, useDeepSeekStore, useAutoTraderStore, usePaperStore, useNewsStore, runAutoTraderTick } = mod.exports;
  useMarketStore.setState({ status: 'binance-live', activeSymbol: 'BTCUSDT' });
  if (model) useDeepSeekStore.getState().setApiKey('mock');
  useNewsStore.setState({ calendarEvents: [], items: [{
    id: 'fixture-eth', symbols: [symbol], title: 'ETH market update', importance: 90,
    impactScore: 9, sentiment: 'BULLISH', publishedAt: clock.now, source: 'test', tag: 'CRYPTO',
  }] });
  const trader = useAutoTraderStore.getState;
  trader().updateConfig({ enableTechScanner: false, ...config });
  trader().start();
  return { smart: mod.exports.useSmartMoneyStore, news: useNewsStore, clock, input, calls, prompts, tick: runAutoTraderTick, trader, paper: usePaperStore, book: usePaperStore.getState, market: useMarketStore,
    preview: mod.exports.previewScenarios, observe: mod.exports.observePosition };
}

test('off-chart decision uses measured ETH inputs end-to-end and overlapping ticks fill once', async () => {
  const { prompts, calls, tick, trader, book, market } = fixture({ model: true, config: { maxLeverage: 6 } });
  tick();
  tick();
  await setImmediate();
  tick();
  await setImmediate();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /ETHUSDT/);
  assert.match(prompts[0], /5m=99\.750* vs 20m=98\.81250*/);
  assert.match(prompts[0], /买盘占比: 70%/);
  assert.match(prompts[0], /1m ATR14: 0\.25%/);
  assert.match(prompts[0], /ATR波段基准: 1\.05%/);
  assert.ok(calls.every(([, contract]) => contract === symbol));
  assert.ok(calls.some(([path, , interval]) => path === 'klines' && interval === '1m'));
  assert.equal(market.getState().activeSymbol, 'BTCUSDT');
  assert.equal(book().tradeHistory.length, 1);
  const [fill] = book().tradeHistory;
  assert.equal(fill.symbol, symbol);
  assert.equal(fill.price, 100.01);
  assert.equal(fill.leverage, 6);
  assert.equal(fill.aiDecision.sizing.riskBudgetUsd, 225);
  assert.equal(trader().lastDecision.engine, 'DeepSeek');
  assert.equal(trader().lastDecision.dynamic, true);
  assert.equal(trader().lastDecision.size, fill.size);
  assert.equal(trader().lastDecision.prices.entry, fill.price);
  assert.equal(trader().lastDecision.prices.stop, book().positions[0].stopLoss);
  assert.equal(trader().lastDecision.prices.target, book().positions[0].takeProfit);
  assert.equal(trader().logs.filter(log => log.level === 'EXEC').length, 1);
});

test('a pending order takes the final slot while the model is still thinking', async () => {
  const { input, tick, trader, book } = fixture({ model: true, config: { maxPositions: 1 } });
  const approval = input.reply();
  const pending = Promise.withResolvers();
  input.reply = () => pending.promise;
  tick();
  await setImmediate();
  assert.ok(book().placeOrder({
    symbol: 'BTCUSDT', type: 'LIMIT', side: 'LONG', executionPrice: 100,
    size: 1, leverage: 3, stopLoss: 99, source: 'AI_AGENT',
  }).ok);
  pending.resolve(approval);
  await setImmediate();
  assert.equal(book().openOrders.length, 1);
  assert.equal(book().positions.length, 0);
  assert.match(trader().lastDecision.reason, /持仓与挂单已达上限/);
});

test('account risk is checked again after an asynchronous model decision', async () => {
  const { input, tick, trader, book } = fixture({ model: true, config: { dailyLossLimit: 100 } });
  const approval = input.reply();
  const pending = Promise.withResolvers();
  input.reply = () => pending.promise;
  tick();
  await setImmediate();
  assert.ok(book().placeOrder({
    symbol: 'BTCUSDT', type: 'LIMIT', side: 'LONG', executionPrice: 1000,
    size: 1, leverage: 3, stopLoss: 905, source: 'AI_AGENT',
  }).ok);
  pending.resolve(approval);
  await setImmediate();
  assert.equal(book().openOrders.length, 1);
  assert.equal(book().positions.length, 0);
  assert.match(trader().lastDecision.reason, /日内可用风险额度/);
});

test('missing depth blocks the model and order but allows the same headline after recovery', async () => {
  const { input, prompts, clock, tick, trader, book } = fixture({ model: true });
  const depth = input.depth;
  input.depth = () => ({ ...depth(), asks: [] });
  tick();
  await setImmediate();
  assert.equal(prompts.length, 0);
  assert.equal(book().positions.length + book().openOrders.length, 0);
  assert.equal(trader().lastDecision.action, '观望');
  assert.deepEqual(trader().processedKeys, {});
  clock.now += 31_000;
  input.depth = depth;
  tick();
  await setImmediate();
  assert.equal(prompts.length, 1);
  assert.equal(book().tradeHistory.length, 1);
});

for (const action of ['stop', 'reconfigure', 'expiry']) {
  test(`a pending model approval is discarded after ${action}`, async () => {
    const { input, tick, trader, book, prompts, clock } = fixture({ model: true });
    const approval = input.reply();
    const pending = Promise.withResolvers();
    input.reply = () => pending.promise;
    tick();
    await setImmediate();
    assert.equal(prompts.length, 1);
    if (action === 'stop') trader().stop();
    else if (action === 'expiry') clock.now += 61_000;
    else trader().updateConfig({ maxLeverage: 8 });
    pending.resolve(approval);
    await setImmediate();
    assert.equal(book().tradeHistory.length + book().openOrders.length, 0);
    if (action === 'reconfigure') assert.match(trader().lastDecision.reason, /参数已变更/);
    if (action === 'expiry') assert.match(trader().lastDecision.reason, /过期/);
  });
}

test('local evaluation uses a lower dynamic allowance, with fixed execution available', async () => {
  for (const dynamicManagement of [true, false]) {
    const { book, trader, tick, prompts } = fixture({ config: { riskProfile: 'LOW', dynamicManagement } });
    tick();
    await setImmediate();
    assert.equal(prompts.length, 0);
    assert.equal(book().positions.length, 0);
    assert.equal(book().openOrders.length, 1);
    const [order] = book().openOrders;
    assert.equal(order.type, 'LIMIT');
    assert.equal(order.aiDecision.sizing.riskBudgetUsd, dynamicManagement ? 150 : 225);
    assert.equal(trader().lastDecision.dynamic, dynamicManagement);
    assert.equal(trader().lastDecision.engine, '本地策略');
  }
});

test('a manual UNI position does not stop ETH signals or change the manual position', async () => {
  const { tick, book, trader } = fixture();
  book().placeOrder({ symbol: 'UNIUSDT', source: 'MANUAL', side: 'LONG', size: 10,
    type: 'MARKET', executionPrice: 4, leverage: 2 });
  const manual = book().positions[0];
  tick();
  await setImmediate();
  assert.equal(trader().running, true);
  assert.equal(trader().lastDecision.symbol, 'ETHUSDT');
  assert.equal(book().positions.find(p => p.symbol === 'UNIUSDT'), manual);
  assert.equal(book().positions.find(p => p.symbol === 'ETHUSDT')?.source, 'AI_AGENT');
});

test('preview runs the four management rules without sending orders', () => {
  const { preview, book, calls, trader } = fixture();
  assert.deepEqual(preview.map(p => p.snapshot.decision.action), ['HOLD', 'TRAIL', 'REDUCE', 'EXIT']);
  assert.equal(preview[1].snapshot.decision.stop, 3227);
  assert.equal(trader().config.managePositions, false);
  assert.equal(book().tradeHistory.length, 0);
  assert.equal(calls.length, 0);
});

function reviewFixture(enabled = true) {
  const f = fixture({ config: { enableMacroHunter: false, managePositions: enabled } });
  const { clock, market, book, input } = f;
  const order = {
    symbol, source: 'AI_AGENT', type: 'MARKET', side: 'LONG', size: 6, leverage: 5, executionPrice: 100,
    takeProfit: 110, stopLoss: 98, management: { initialStop: 98 },
  };
  book().placeOrder(order);
  const quote = (price, age = 0) => market.setState({ tickers: {
    [symbol]: { symbol, lastPrice: price, tradeTime: clock.now - age },
  } });
  const bars = (interval, step = 0.1, end = 103) => {
    const ms = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000 }[interval];
    return Array.from({ length: 61 }, (_, i) => {
      const value = end + (i - 59) * step;
      return [(Math.floor(clock.now / ms) - 60 + i) * ms, value, value + 0.1, value - 0.1, value, 5];
    });
  };
  input.klines = interval => bars(interval);
  clock.now += 600000;
  quote(103);
  return { ...f, quote, bars, order };
}

test('only opted-in new auto entries carry a management mandate', async () => {
  for (const managePositions of [false, true]) {
    const { tick, book } = fixture({ config: { managePositions } });
    tick();
    await setImmediate();
    const [p] = book().positions;
    assert.equal(p.management?.initialStop, managePositions ? p.stopLoss : undefined);
  }
});

test('observer has no side effects, runner uses the same closed candles and trails only once', async () => {
  const { tick, calls, book, observe, trader, clock, quote, input, bars } = reviewFixture();
  const original = book().positions[0];
  const snapshot = await observe(original);
  assert.equal(snapshot.decision.action, 'TRAIL');
  assert.equal(book().positions[0], original);
  tick(); tick();
  await setImmediate();
  assert.equal(book().positions[0].stopLoss, 101.5);
  assert.equal(calls.length, 4);
  assert.equal(trader().logs.filter(l => l.level === 'EXEC').length, 1);
  clock.now += 300000;
  quote(102);
  input.klines = frame => bars(frame, -0.1, 102);
  tick();
  await setImmediate();
  assert.equal(book().positions.length, 0);
  assert.equal(book().tradeHistory[0].managementAction, 'EXIT');
  assert.equal(trader().lastTradeAt[symbol], clock.now);
});

test('stale quotes, switches, stale responses, incomplete candles and account halt cannot change a position', async () => {
  for (const mode of ['stale', 'disabled', 'halted', 'stop', 'switch', 'reconnect', 'missing', 'newBar', 'changed']) {
    const { tick, calls, book, trader, clock, input, quote, paper, market, bars } = reviewFixture(mode !== 'disabled');
    const original = book().positions[0];
    if (mode === 'stale') quote(103, 6000);
    if (mode === 'halted') paper.setState({ aiHalted: true });
    if (mode === 'missing') input.klines = frame => bars(frame).slice(0, 59);
    tick();
    if (mode === 'stop') trader().stop();
    if (mode === 'switch') trader().updateConfig({ managePositions: false });
    if (mode === 'reconnect') market.setState({ feedVersion: 3 });
    if (mode === 'newBar') clock.now += 300000;
    if (mode === 'changed') paper.setState({ positions: [{ ...original }] });
    await setImmediate();
    if (['stale', 'disabled', 'halted'].includes(mode)) assert.equal(calls.length, 0);
    assert.deepEqual(book().positions, [original], mode);
    assert.equal(book().tradeHistory.length, 1);
  }
});

test('a missing symbol is skipped while the other AI position is managed', async () => {
  const { tick, book, market, input, bars, order, clock } = reviewFixture();
  book().placeOrder({ ...order, symbol: 'SOLUSDT' }, clock.now - 600000);
  market.setState(s => ({ tickers: { ...s.tickers, SOLUSDT: { lastPrice: 104, tradeTime: clock.now } } }));
  input.klines = (frame, sym) => sym === 'SOLUSDT' ? [] : bars(frame);
  tick();
  await setImmediate();
  assert.equal(book().positions.find(p => p.symbol === symbol).stopLoss, 101.5);
  assert.equal(book().positions.find(p => p.symbol === 'SOLUSDT').stopLoss, 98);
});

test('only closed candles count and weakening cannot keep reducing a position', async () => {
  const { tick, bars, clock, input, quote, book } = reviewFixture();
  input.klines = frame => {
    const candles = bars(frame, frame.endsWith('m') ? -0.1 : 0.1);
    candles.at(-1).fill(10000, 1);
    return candles;
  };
  tick();
  await setImmediate();
  assert.equal(book().positions[0].size, 4);
  assert.equal(book().tradeHistory[0].managementAction, 'REDUCE');
  clock.now += 300000;
  quote(103);
  tick();
  await setImmediate();
  assert.equal(book().positions[0].size, 4);
  assert.equal(book().positions[0].stopLoss, 98);
  assert.equal(book().tradeHistory.length, 2);
});

test('management mirrors short stops and rejects an unconfirmed 1R jump', async () => {
  for (const confirmed of [false, true]) {
    const { tick, bars, book, input, order, clock, quote } = reviewFixture();
    book().closePosition(book().positions[0].id, 100);
    book().placeOrder({ ...order, side: 'SHORT', stopLoss: 102, management: { initialStop: 102 }, takeProfit: 90 }, clock.now - 600000);
    input.klines = frame => bars(frame, -0.1, confirmed ? 97 : 99);
    quote(97);
    tick();
    await setImmediate();
    const [pos] = book().positions;
    assert.equal(pos.stopLoss, confirmed ? 98.5 : 102);
    if (confirmed) {
      book().onPriceTick(symbol, 98.6);
      assert.equal(book().tradeHistory[0].lastTrail.from, 102);
      assert.equal(book().tradeHistory[0].lastTrail.to, 98.5);
    }
  }
});

test('68 is the model output, not the headline score or an automatic pass', async () => {
  for (const dynamicManagement of [true, false]) {
    const { input, news, tick, trader, book } = fixture({ model: true, config: { dynamicManagement, minConfidence: 65 } });
    const story = news.getState().items[0];
    news.setState({ items: [{ ...story, aiScored: true, impactBreakdown: 'DeepSeek 评估：宏观政策变化' }] });
    input.reply = () => ({ action: 'LONG', confidence: 68, confidenceReason: '买盘占比 70%，缺少持仓共识', headline: '价格走强', reasons: ['买盘更强'] });
    tick();
    await setImmediate();
    if (dynamicManagement) {
      assert.equal(book().tradeHistory.length, 0);
      assert.match(trader().lastDecision.reason, /68.*75/);
      assert.match(trader().logs[0].scoreNote, /DeepSeek.*68.*75/);
      continue;
    }
    const { confidence, trace } = book().tradeHistory[0].aiDecision;
    assert.equal(confidence, 68);
    assert.equal(trace.trigger.impact, 9);
    assert.match(trace.trigger.details.join(' '), /宏观政策变化/);
    assert.match(trace.scoring.join(' '), /DeepSeek 自评 68.*≥ 65/);
    assert.match(trace.scoring.join(' '), /缺少持仓共识/);
    assert.match(trace.direction.join(' '), /99.75.*98.8125.*70%/);
    assert.equal(trace.automatic.minimum, 65);
    assert.equal(trace.automatic.signalMinimum, 7);
    assert.equal(trace.automatic.orderType, 'MARKET');
    assert.match(trace.automatic.checks.join(' '), /卖一 100.01/);
  }
});

test('local scoring, whale cap and original approval survive a later limit fill', async () => {
  const { book, trader, tick, smart, clock } = fixture({ config: { riskProfile: 'LOW' } });
  smart.setState({ consensus: { [symbol]: { longCount: 4, shortCount: 1, dominantSide: 'LONG', consensusPct: 80 } } });
  tick();
  await setImmediate();
  const [order] = book().openOrders;
  const saved = structuredClone(order.aiDecision);
  assert.equal(saved.confidence, 96);
  assert.match(saved.trace.scoring.join(' '), /82.*12.*94.*94 \+ 6.*96/);
  assert.match(saved.trace.direction.join(' '), /99.75.*98.8125.*买量 7.*卖量 3/);
  assert.equal(saved.trace.automatic.minimum, 82);
  assert.match(saved.trace.automatic.checks.join(' '), /综合分.*趋势.*同向盘口.*置信度/);
  trader().updateConfig({ minConfidence: 95 });
  smart.setState({ consensus: {} });
  clock.now += 20_000;
  book().onPriceTick(symbol, order.price, clock.now);
  assert.deepEqual(book().tradeHistory[0].aiDecision, saved);
  assert.ok(saved.trace.evaluatedAt < book().tradeHistory[0].timestamp);
});

test('missing model score is identified as fallback rather than a model opinion', async () => {
  const { input, tick, book } = fixture({ model: true, config: { dynamicManagement: false, minConfidence: 70 } });
  input.reply = () => ({ action: 'LONG' });
  tick();
  await setImmediate();
  assert.match(book().tradeHistory[0].aiDecision.trace.scoring[0], /默认值 72/);
});

test('local headline trigger keeps actual keyword matches and component scores after refresh', async () => {
  const { tick, book, news } = fixture();
  await news.getState().fetchRealNews();
  const [item] = news.getState().items;
  assert.equal(item.importance, 24 + (10 + 9 + 4) + (6 + 10) + 20);
  assert.equal(item.sentiment, 'BULLISH');
  tick();
  await setImmediate();
  news.setState({ items: [] });
  const { trigger } = book().tradeHistory[0].aiDecision.trace;
  assert.equal(trigger.source, 'RTRS');
  assert.equal(trigger.impact, 8.3);
  assert.match(trigger.details.join(' '), /权威 24.*催化 23.*关联 16.*时效 20.*etf.*批准.*看多 2/);
});
