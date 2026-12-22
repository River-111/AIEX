import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

// Exercise the real stores together without touching the browser, the user's account or the network.
function loadFeed(browser) {
  const { outputFiles } = buildSync({
    stdin: {
      contents: `
        export { startMarketFeed, useMarketStore } from './marketStore'
        export { subscribeCandles } from './candleFeed'
        export { usePaperStore } from '@/shared/paper-engine/paperStore'
      `,
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
    platform: 'node', bundle: true, write: false,
  });
  const mod = { exports: {} };
  const load = new Function('module', 'exports', 'require', ...Object.keys(browser), outputFiles[0].text);
  load(mod, mod.exports, createRequire(import.meta.url), ...Object.values(browser));
  return mod.exports;
}

test('live trades skip gaps across refresh and still trigger protective exits', async t => {
  const sockets = [];
  class Socket {
    static OPEN = 1;
    readyState = Socket.OPEN;
    constructor(url) {
      this.url = url;
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    send() {}
    close() { this.readyState = 3; }
    trade(data, symbol = 'solusdt') {
      this.onmessage({ data: JSON.stringify({ stream: symbol + '@aggTrade', data }) });
    }
  }
  const now = Date.parse('2026-12-16T17:18:38+08:00');
  const tick = (a, price) => ({ a, p: String(price), q: '1', T: now + a, m: false });
  const requests = [];
  const fetch = async url => {
    const { pathname, searchParams } = new URL(url, 'https://test.invalid');
    if (pathname.endsWith('/exchangeInfo')) {
      const contract = { symbol: 'TESTUSDT', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' };
      return Response.json({ symbols: [contract, { ...contract, symbol: 'OLDUSDT', status: 'SETTLING' }] });
    }
    if (pathname.endsWith('/aggTrades')) {
      requests.push([searchParams.get('symbol'), searchParams.get('fromId')]);
      if (searchParams.get('fromId') === '104') return Response.json([tick(104, 55.21)]);
      return Response.json([tick(101, 54.63), tick(102, 54.61)]);
    }
    if (pathname.endsWith('/klines')) {
      const step = searchParams.get('interval') === '1m' ? 60_000 : 900_000;
      const current = Math.floor(now / step) * step;
      return Response.json([
        [current - step, '55.30', '55.40', '54.50', '55.20', '5'],
        [current, '55.30', '55.50', '55.20', '55.20', '10'], // REST lags behind the wick
      ]);
    }
    if (pathname.endsWith('/depth')) return Response.json({ bids: [], asks: [] });
    if (pathname.endsWith('/trades')) return Response.json([]);
    return Response.json({ lastPrice: '55.27' });
  };
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const saved = new Map();
  const sessionStorage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  const window = Object.assign(new EventTarget(), { localStorage, sessionStorage, setTimeout, clearTimeout });
  const { startMarketFeed, useMarketStore, usePaperStore, subscribeCandles } = loadFeed({
    Date: class extends Date { static now() { return now; } },
    window, localStorage, sessionStorage, fetch, WebSocket: Socket,
    document: Object.assign(new EventTarget(), { hidden: false }), navigator: { onLine: true },
  });
  let stop = startMarketFeed();
  t.after(() => stop());
  assert.ok(usePaperStore.getState().placeOrder({
    type: 'MARKET', side: 'SHORT', symbol: 'SOLUSDT', executionPrice: 55.27, size: 435.04,
    leverage: 5, partialTpPrice: 54.636, stopLoss: 55.904, takeProfit: 53.875,
  }).ok);
  let bar;
  t.after(subscribeCandles('SOLUSDT', '15m', bars => { bar = bars.at(-1); }));
  await setImmediate();
  const [market] = sockets.filter(s => s.url.includes('/market/stream'));
  for (const symbol of ['btc', 'eth', 'sol']) assert.ok(market.url.includes(symbol + 'usdt@aggTrade'));
  assert.equal(usePaperStore.getState().positions[0].size, 435.04, 'historical lows must not trigger orders');

  market.trade(tick(700, 44000), 'btcusdt');
  market.trade(tick(100, 55.21));
  useMarketStore.getState().setActiveSymbol('SOLUSDT');
  market.trade(tick(103, 55.02));
  assert.equal(useMarketStore.getState().status, 'binance-live');
  assert.deepEqual(requests, []);
  assert.equal(usePaperStore.getState().positions[0].size, 435.04);
  assert.equal(bar.close, 55.02);
  market.trade(tick(100, 55.21));
  market.trade(tick(101, 54.63));
  await setImmediate();
  assert.equal(sockets.filter(s => s.url.includes('/market/stream')).length, 1);
  assert.equal(useMarketStore.getState().tickers.SOLUSDT.lastPrice, 55.02);
  market.trade(tick(104, 54.63));
  const { positions, tradeHistory } = usePaperStore.getState();
  assert.deepEqual(tradeHistory.map(r => r.action), ['PARTIAL_CLOSE_SHORT', 'OPEN_SHORT']);
  assert.equal(tradeHistory[0].price, 54.63);
  assert.equal(tradeHistory[0].size, 217.52);
  assert.equal(positions[0].size, 217.52);
  assert.equal(positions[0].stopLoss, 55.204);

  saved.set('ai-futures-aggregate-cursors-v1', JSON.stringify({ SOLUSDT: { id: 104, time: now } }));
  stop();
  stop = startMarketFeed();
  await setImmediate();
  const resumed = sockets.findLast(s => s.url.includes('/market/stream'));
  assert.notEqual(resumed, market);
  resumed.trade(tick(701, 44001), 'btcusdt');
  resumed.trade(tick(30000, 55.04));
  assert.equal(usePaperStore.getState().positions.length, 1);
  resumed.trade(tick(30001, 55.21));
  await setImmediate();
  assert.deepEqual(requests, []);
  assert.equal(useMarketStore.getState().tickers.BTCUSDT.lastPrice, 44001);
  const final = usePaperStore.getState();
  assert.equal(final.positions.length, 0);
  assert.deepEqual(final.tradeHistory.map(r => r.action), ['CLOSE_SHORT', 'PARTIAL_CLOSE_SHORT', 'OPEN_SHORT']);
  assert.equal(final.tradeHistory[0].price, 55.21);
  assert.equal(final.tradeHistory[0].size, 217.52);

  assert.deepEqual(useMarketStore.getState().contracts, ['TESTUSDT']);
  useMarketStore.getState().setActiveSymbol('TESTUSDT');
  assert.ok(final.placeOrder({
    type: 'LIMIT', side: 'LONG', symbol: 'TESTUSDT', executionPrice: 0.00001234,
    size: 1000000, leverage: 2, stopLoss: 0.000012,
  }).ok);
  useMarketStore.getState().setActiveSymbol('BTCUSDT');
  resumed.trade(tick(800, 0.00001233), 'testusdt');
  assert.equal(usePaperStore.getState().positions[0]?.symbol, 'TESTUSDT');
  resumed.trade(tick(801, 0.00001199), 'testusdt');
  assert.equal(usePaperStore.getState().positions.length, 0);
});
