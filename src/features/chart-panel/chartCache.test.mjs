import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const bundle = buildSync({
  stdin: {
    contents: `
      export * from './chartCache'
      export * from '@/shared/binance/publicRest'
      export * from '@/shared/binance/candleFeed'
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  platform: 'node', bundle: true, write: false,
}).outputFiles[0].text;

function browser() {
  let now = 1700000000000;
  const storage = new Map();
  const session = { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) };
  return {
    advance: ms => { now += ms; },
    load(fetch) {
      const mod = { exports: {} };
      new Function('module', 'fetch', 'sessionStorage', 'Date', bundle)(
        mod, fetch, session, class extends Date { static now() { return now; } });
      return mod.exports;
    },
  };
}

test('429 stops proxy fallback and survives reload until Retry-After', async () => {
  const tab = browser();
  let requests = 0;
  const fetch = async () => ++requests === 1
    ? new Response(null, { status: 429, headers: { 'Retry-After': '12' } })
    : Response.json([42]);
  await assert.rejects(tab.load(fetch).fetchBinancePublicJson('/test'), /429/);
  const next = tab.load(fetch);
  await assert.rejects(next.fetchBinancePublicJson('/test'), /cooling/);
  assert.equal(requests, 1);
  tab.advance(12001);
  assert.deepEqual(await next.fetchBinancePublicJson('/test'), [42]);
});

test('live history loads without trade recovery, then reload cache is chart-only', async t => {
  const tab = browser();
  const api = tab.load(async () => Response.json([[60000,1,2,1,2,5],[120000,2,3,2,3,6]]));
  api.setFeedConnected(true);
  let view;
  const draw = (bars,event) => { view = [bars.length,event]; };
  const stop = api.subscribeChartCandles('UNIUSDT','1m',draw);
  await setImmediate();
  assert.deepEqual(view, [2,'snapshot']);
  stop();
  const reload = tab.load(async () => new Response(null,{status:429}));
  t.after(reload.subscribeChartCandles('UNIUSDT','1m',draw));
  assert.deepEqual(view,[2,'stale']);
  let live;
  t.after(reload.subscribeCandles('UNIUSDT','1m', bars => { live = bars; }));
  await setImmediate();
  assert.deepEqual(live,[]);
  assert.deepEqual(view,[2,'stale']);
});
