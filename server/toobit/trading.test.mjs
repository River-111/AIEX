import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { account, entry, toobit, v2 } from './exchange.mjs';
import { trading } from './trading.mjs';
import { config, gateway, port } from './server.mjs';
import { EventEmitter } from 'node:events';

const symbol = 'BTC-SWAP-USDT';
const spec = {
  symbol, status: 'TRADING', inverse: false, marginToken: 'USDT', contractMultiplier: '0.001', minTradePrecision: '0.1',
  filters: [
    { filterType: 'PRICE_FILTER', tickSize: '0.1', minPrice: '0.1', maxPrice: '10000000' },
    { filterType: 'LOT_SIZE', minQty: '0.0001', stepSize: '0.0001', maxQty: '120' },
  ],
};
const settings = { maxOrder: 500, maxDaily: 700, maxLeverage: 5, symbols: [symbol], accountId: 'test' };
const open = { op: 'preview', symbol, direction: 'LONG', action: 'OPEN', budget: 400, leverage: 3, stopPct: 2, takePct: 4 };
const confirm = plan => ({ op: 'confirm', id: plan.id, symbol, confirm: 'TOOBIT ' + symbol });
function fixture() {
  const state = {
    now: 1800000000000, available: 2000, positions: [], orders: [], protection: [], sent: [], journal: [], ask: '40000',
    marginType: 'ISOLATED', leverage: 3, quoteLag: 0,
  };
  const api = async (path, params, method) => {
    if (path.endsWith('/balance')) return [{ coin: 'USDT', availableBalance: state.available }];
    if (path.endsWith('/accountLeverage')) return [{ symbolId: symbol, leverage: state.leverage, marginType: state.marginType }];
    if (path.endsWith('/positions')) return state.positions;
    if (path.endsWith('/open-orders')) return state.orders;
    if (path.endsWith('/open-algo-orders')) return params.stopCategory === 'STOP' ? [] : state.protection;
    if (path.endsWith('/exchangeInfo')) return { contracts: [spec] };
    if (path.endsWith('/bookTicker')) return [{ t: state.now - state.quoteLag, s: symbol, a: state.ask, b: '39999.9' }];
    if (path.endsWith('/klines')) return Array.from({ length: 300 }, (_, i) =>
      [params.startTime + 900000 * i, 0, 0, 0, i === 299 ? '40100' : '40000']);
    assert.equal(path, v2 + 'order');
    if (method === 'POST') {
      assert.equal(state.journal.at(-1).status, 'SUBMITTING');
      state.sent.push(params);
      if (state.timeout) throw new Error('timeout');
    }
    const row = state.sent.at(-1);
    if (!method) assert.equal(params.origClientOrderId, row.newClientOrderId);
    return { ...row, clientOrderId: row.newClientOrderId, orderId: '123456789123456789', status: 'FILLED', avgPrice: '40000', executedQty: row.quantity };
  };
  const start = () => trading({ api, settings, read: () => [...state.journal], write: r => state.journal.push(r), clock: () => state.now });
  return { start, handle: start(), state, api };
}

test('credentials and limits are mandatory, gateway checks origin, host and bearer before dispatch', async () => {
  assert.throws(() => config({}), /TOOBIT_API_KEY/);
  let calls = 0;
  const server = gateway(async () => { calls++; return {}; }, 'abc');
  const request = async (origin, authorization, host = '127.0.0.1:' + port) => {
    const req = Object.assign(new EventEmitter(), {
      headers: { origin, authorization, host, 'content-type': 'application/json', 'content-length': '2' },
      method: 'POST', url: '/trade', setEncoding() {}, async *[Symbol.asyncIterator]() { yield '{}'; },
    });
    return new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead: resolve, end() {} }));
  };
  assert.equal(await request('https://other.example', 'Bearer abc'), 403);
  assert.equal(await request('http://localhost:5173', 'Bearer abc', 'other.example'), 403);
  assert.equal(await request('http://localhost:5173', 'Bearer bad'), 401);
  assert.equal(await request('http://localhost:5173', 'Bearer abc'), 200);
  assert.equal(calls, 1);
});

test('only signed private requests carry the API header and v2 envelope is validated', async () => {
  const api = toobit({ key: 'test', secret: 'fake', clock: () => 123, transport: async (uri, options) => {
    const url = new URL(uri);
    assert.equal(url.origin, 'https://api.toobit.com');
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/api/v1/exchangeInfo') {
      assert.deepEqual(options.headers, {});
      assert.equal(url.search, '');
      return Response.json({ contracts: [] });
    }
    assert.equal(options.headers['X-BB-APIKEY'], 'test');
    const payload = 'symbol=BTC-SWAP-USDT&timestamp=123&recvWindow=5000';
    assert.equal(url.search, '?' + payload + '&signature=' + createHmac('sha256', 'fake').update(payload).digest('hex'));
    return Response.json({ code: 200, data: { orderId: '123' } });
  } });
  await api('/api/v1/exchangeInfo');
  assert.equal((await api(v2 + 'order', { symbol }, 'POST')).orderId, '123');
});

test('contract quantity uses both precision grids, rounds down and never rounds a small order up', () => {
  const m = { spec, ask: '45127.1', bid: '45127' };
  const long = entry(m, 'LONG', 100, 2, 5);
  assert.equal(long.quantity, '2.2');
  assert.equal(long.price, '45127.1');
  assert.equal(long.stopLoss, '44224.6');
  assert.equal(long.timeInForce, 'IOC');
  assert.equal(long.slOrderType, 'MARKET');
  assert.throws(() => entry(m, 'LONG', 1, 2, 5), /数量/);
  const short = entry({ ...m, spec: { ...spec, minTradePrecision: '1' } }, 'SHORT', 100, 2, 5);
  assert.equal(short.quantity, '2.0');
  assert.equal(short.side, 'SELL');
  assert.ok(+short.takeProfit < +short.price && +short.stopLoss > +short.price);
});

test('preview sends no order, confirmation is single use and upload fields cannot replace the approved order', async () => {
  const { state, handle } = fixture();
  const plan = await handle(open);
  assert.equal(state.sent.length, 0);
  await assert.rejects(handle({ ...confirm(plan), confirm: '' }), /审批/);
  const res = await handle({ ...confirm(plan), budget: 99999, direction: 'SHORT' });
  assert.equal(res.receipt.status, 'FILLED');
  assert.equal(state.sent[0].side, 'BUY');
  assert.equal(state.sent[0].quantity, '10.0');
  assert.equal(state.sent[0].stopLoss, '39200.0');
  await assert.rejects(handle(confirm(plan)), /审批/);
  await assert.rejects(handle(open), /限额/);
  assert.equal(state.sent.length, 1);
});

test('re-check stale quotes, permissions, order limits, position conflicts and changing balances before send', async () => {
  const { handle, state } = fixture();
  await assert.rejects(handle({ ...open, symbol: 'UNKNOWN' }), /白名单/);
  await assert.rejects(handle({ ...open, budget: 501 }), /限额/);
  await assert.rejects(handle({ ...open, leverage: 4 }), /杠杆/);
  for (const change of [{ available: 0 }, { marginType: 'CROSS' }, { orders: [{}] }, { quoteLag: 30000 }, { ask: '45000' }, { now: state.now + 31000 }]) {
    const previous = { ...state };
    const plan = await handle(open);
    Object.assign(state, change);
    await assert.rejects(handle(confirm(plan)));
    Object.assign(state, previous);
  }
  assert.equal(state.sent.length, 0);
});

test('ambiguous submission survives restart, only original client ID is queried', async () => {
  const { handle, state, start } = fixture();
  state.timeout = true;
  const res = await handle(confirm(await handle(open)));
  assert.equal(res.receipt.status, 'UNKNOWN');
  const restart = start();
  const status = await restart({ op: 'status', symbol });
  assert.equal(status.last.status, 'FILLED');
  assert.equal(status.last.clientId, res.receipt.clientId);
  assert.equal(state.sent.length, 1);
});

test('only active full-quantity stop protection counts and close uses the opposite side on the same position', async () => {
  const { state, handle, api } = fixture();
  state.positions = [{ symbol, side: 'SHORT', position: '2.3', available: '2.3' }];
  const stop = { symbol, positionSide: 'SHORT', side: 'BUY', stopType: 'FIXED_STOP', stopOrderType: 'STOP_LOSS',
    type: 'STOP_PROFIT_LOSS_MARKET', stopPrice: '42000', origQty: '2.3', status: 'ORDER_NEW' };
  state.protection = [{ ...stop, origQty: '1' }, { ...stop, status: 'ORDER_NOT_EFFECTIVE' }];
  assert.deepEqual((await account(api, symbol)).positions[0].stops, []);
  state.protection.push(stop);
  assert.equal((await account(api, symbol)).positions[0].stops[0].price, '42000');
  await assert.rejects(handle(open), /持仓/);
  await handle(confirm(await handle({ ...open, action: 'CLOSE', direction: 'SHORT' })));
  assert.equal(state.sent[0].side, 'BUY');
  assert.equal(state.sent[0].positionSide, 'SHORT');
  assert.equal(state.sent[0].quantity, '2.3');
  assert.equal(state.sent[0].stopLoss, undefined);
});

test('one authorized EMA crossover, missed heartbeat and stop all fail closed after consumption', async () => {
  const { state, handle } = fixture();
  const arm = async () => {
    const plan = await handle({ ...open, direction: 'EMA', fast: 12, slow: 26, interval: '15m', hours: 1 });
    assert.ok((await handle(confirm(plan))).waiting);
    return { op: 'tick', symbol, id: plan.id };
  };
  const first = await arm();
  await handle({ op: 'stop', symbol });
  await assert.rejects(handle(first));
  const missed = await arm();
  state.now += 50000;
  await assert.rejects(handle(missed));
  state.now = Math.ceil(state.now / 900000) * 900000 - 5000;
  const tick = await arm();
  assert.ok((await handle(tick)).waiting);
  state.now += 10000;
  assert.equal((await handle(tick)).receipt.status, 'FILLED');
  await assert.rejects(handle(tick));
  assert.equal(state.sent.length, 1);
});
