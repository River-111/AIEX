import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const bundle = buildSync({
  stdin: {
    contents: `
      export * from './decisionSnapshot'
      export { useMarketStore, startMarketFeed } from './marketStore'
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  platform: 'node', bundle: true, write: false,
}).outputFiles[0].text;

function fixture() {
  const clock = { now: Date.parse('2026-12-15T11:00:30Z') };
  const calls = [];
  const sockets = [];
  class Socket {
    static OPEN = 1;
    readyState = Socket.OPEN;
    constructor() {
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    send() {}
    close() { this.readyState = 3; }
    emit(stream, data) {
      this.onmessage({ data: JSON.stringify({ stream, data }) });
    }
  }

  const payload = {
    exchangeInfo: () => ({ symbols: [] }),
    depth: () => ({ T: clock.now, bids: [['100', '4'], ['99', '2']], asks: [['101', '3'], ['103', '5']] }),
    price: symbol => ({ symbol, price: '100.4', time: clock.now }),
    '24hr': symbol => ({ symbol, lastPrice: '99', priceChangePercent: '0.4', closeTime: clock.now }),
    klines: () => Array.from({ length: 30 }, (_, i) => [
      (Math.floor(clock.now / 60000) - 29 + i) * 60000, '100', '102', '99', '100.5', '40',
    ]),
  };
  async function fetch(url) {
    const { pathname, searchParams } = new URL(url, 'https://test.invalid');
    const symbol = searchParams.get('symbol');
    const endpoint = pathname.split('/').at(-1);
    calls.push([endpoint, symbol, searchParams.get('interval')]);
    const value = await payload[endpoint](symbol);
    return value instanceof Response ? value : Response.json(value);
  }
  const localStorage = { getItem: () => null, setItem() {} };
  const browser = {
    Date: class extends Date { static now() { return clock.now; } },
    sessionStorage: localStorage, localStorage, navigator: { onLine: true },
    fetch, WebSocket: Socket, window: Object.assign(new EventTarget(), { localStorage }),
    document: Object.assign(new EventTarget(), { hidden: false }),
  };
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', ...Object.keys(browser), bundle)(
    mod, mod.exports, createRequire(import.meta.url), ...Object.values(browser),
  );
  mod.exports.useMarketStore.setState({ status: 'binance-live' });
  return { ...mod.exports, clock, sockets, calls, payload, navigator: browser.navigator };
}

test('the active chart uses live 1m candles, ordered trades and exchange-stamped depth', async t => {
  const { getDecisionSnapshot, startMarketFeed, sockets, clock, calls, useMarketStore } = fixture();
  t.after(startMarketFeed());
  await setImmediate();
  const market = sockets.find(s => s.onopen);
  const book = sockets.find(s => !s.onopen);
  market.emit('btcusdt@aggTrade', { a: 1, T: clock.now, p: '100.7', q: '1', m: true });
  market.emit('btcusdt@markPrice@1s', { E: clock.now, p: '100.8', r: '0.0002' });
  book.emit('btcusdt@depth10@100ms', { T: clock.now, b: [['100', '7']], a: [['101', '6']] });
  calls.length = 0;
  const snapshot = await getDecisionSnapshot('BTCUSDT');
  assert.equal(snapshot.lastPrice, 100.7);
  assert.equal(snapshot.candles.at(-1).close, 100.7);
  assert.equal(snapshot.bids[0].qty, 7);
  assert.equal(snapshot.fundingRate, 0.0002);
  assert.equal(snapshot.priceChangePercent, 0.4);
  assert.deepEqual(calls, []);
  clock.now += 6000;
  const updated = await getDecisionSnapshot('BTCUSDT');
  assert.equal(updated.fundingRate, undefined);
  assert.equal(updated.lastPrice, 100.4);
  assert.equal(updated.candles.at(-1).close, 100.5);
  assert.equal(updated.bids[0].qty, 4);
  assert.equal(useMarketStore.getState().tickers.BTCUSDT.lastPrice, 100.7, 'REST data never drives the paper feed');
});

test('off-chart inputs are keyed by instrument and coalesced even through a chart switch', async () => {
  const { getDecisionSnapshot, useMarketStore, clock, calls } = fixture();
  const one = getDecisionSnapshot('ETHUSDT');
  const two = getDecisionSnapshot('ETHUSDT');
  useMarketStore.getState().setActiveSymbol('SOLUSDT');
  const result = await one;
  assert.equal(await two, result);
  assert.equal(await getDecisionSnapshot('ETHUSDT'), result);
  assert.equal(result.symbol, 'ETHUSDT');
  assert.equal(result.candles.length, 20);
  assert.equal(result.candles.at(-1).time, Math.floor(clock.now / 60000) * 60);
  assert.equal(result.asks[1].total, 8);
  assert.equal(result.fundingRate, undefined);
  assert.equal(result.priceChangePercent, undefined);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([, symbol]) => symbol === 'ETHUSDT'));
  assert.ok(calls.some(([endpoint, , interval]) => endpoint === 'klines' && interval === '1m'));
  assert.equal(useMarketStore.getState().activeSymbol, 'SOLUSDT');
  assert.deepEqual(useMarketStore.getState().bids, []);
  clock.now += 1200;
  assert.notEqual(await getDecisionSnapshot('ETHUSDT'), result);
});

test('reject incomplete candles, invalid quotes and empty, crossed, or stale books', async () => {
  const { clock, payload, getDecisionSnapshot } = fixture();
  const bars = payload.klines();
  const bad = [
    ['klines', bars.slice(-19)],
    ['klines', bars.slice(0, -1)],
    ['klines', bars.filter((_, i) => i !== 20)],
    ['klines', [...bars.slice(0, -1), [bars.at(-1)[0], 100, 90, 99, 95, 5]]],
    ['price', { ...payload.price('SOLUSDT'), price: 'NaN' }],
    ['price', payload.price('BTCUSDT')],
    ['price', { ...payload.price('SOLUSDT'), time: clock.now - 6000 }],
    ['depth', { ...payload.depth(), T: clock.now - 6000 }],
    ['depth', { ...payload.depth(), bids: [] }],
    ['depth', { ...payload.depth(), asks: [['99', '5']] }],
    ['depth', { ...payload.depth(), asks: [['101', '0']] }],
  ];
  for (const [field, response] of bad) {
    const previous = payload[field];
    payload[field] = () => response;
    assert.equal(await getDecisionSnapshot('SOLUSDT'), null, field);
    payload[field] = previous;
  }
});

test('expiry, offline state, and reconnection invalidate snapshots and pending requests', async () => {
  const { useMarketStore, getDecisionSnapshot, isDecisionSnapshotFresh, clock, navigator } = fixture();
  const current = await getDecisionSnapshot('BTCUSDT');
  assert.equal(isDecisionSnapshotFresh(current), true);
  assert.equal(isDecisionSnapshotFresh(current, clock.now + 5001), false);
  navigator.onLine = false;
  assert.equal(await getDecisionSnapshot('BTCUSDT'), null);
  navigator.onLine = true;
  const pending = getDecisionSnapshot('SOLUSDT');
  useMarketStore.setState({ status: 'reconnecting' });
  assert.equal(await pending, null);
  useMarketStore.setState({ status: 'binance-live', feedVersion: 1 });
  assert.equal(isDecisionSnapshotFresh(current), false);
  const previousSession = getDecisionSnapshot('SOLUSDT');
  useMarketStore.setState({ feedVersion: 2 });
  assert.equal(await previousSession, null);
});

test('REST throttling cannot be bypassed through a proxy or a stale snapshot', async () => {
  const { calls, payload, getDecisionSnapshot } = fixture();
  payload.depth = () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } });
  assert.equal(await getDecisionSnapshot('BTCUSDT'), null);
  assert.equal(calls.filter(([endpoint]) => endpoint === 'depth').length, 1);
  calls.length = 0;
  assert.equal(await getDecisionSnapshot('ETHUSDT'), null);
  assert.deepEqual(calls, []);
});
