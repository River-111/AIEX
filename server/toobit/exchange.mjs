import { createHmac } from 'node:crypto';

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function toobit({ key, secret, transport = fetch, clock = Date.now }) {
  let cooldown = 0;
  return async (path, params = {}, method = 'GET') => {
    check(clock() >= cooldown, 'Toobit 已限流，请稍后再试');
    const signed = path.startsWith('/api/') && path !== '/api/v1/exchangeInfo';
    const query = new URLSearchParams(params);
    const headers = {};
    if (signed) {
      query.set('timestamp', String(clock()));
      query.set('recvWindow', '5000');
      query.set('signature', createHmac('sha256', secret).update(query.toString()).digest('hex'));
      headers['X-BB-APIKEY'] = key;
    }
    let response;
    let data;
    try {
      response = await transport('https://api.toobit.com' + path + '?' + query, {
        method, headers, signal: AbortSignal.timeout(8000), redirect: 'error',
      });
      if ([418, 429].includes(response.status)) {
        cooldown = clock() + Math.max(60, Number(response.headers.get('retry-after')) || 0) * 1000;
      }
      data = await response.json();
    } catch {
      throw new Error('Toobit 网络或响应异常，请核对交易所订单');
    }
    const v2 = path.startsWith('/api/v2/');
    if (!response.ok || (v2 && data?.code !== 200) || Number(data?.code) < 0) {
      const code = Number(data?.code) || response.status;
      const error = new Error('Toobit 返回错误 ' + code + (code === -1021 ? '，请同步系统时间' : ''));
      // Only explicit parameter / permission rejections are known not to have filled.
      error.rejected = response.status < 500 && [-1021, -1022, -2014, -2015, -1100, -1102].includes(code);
      throw error;
    }
    return v2 ? data.data : data;
  };
}

export const v2 = '/api/v2/futures/';
const v1 = '/api/v1/futures/';

export async function account(api, symbol) {
  const [balances, leverage, positions, orders, plans, protection] = await Promise.all([
    api(v1 + 'balance'), api(v1 + 'accountLeverage', { symbol }), api(v1 + 'positions', { symbol }),
    api(v2 + 'open-orders', { symbol }),
    api(v2 + 'open-algo-orders', { symbol, stopCategory: 'STOP' }),
    api(v2 + 'open-algo-orders', { symbol, stopCategory: 'STOP_PROFIT_LOSS', limit: 1000 }),
  ]);
  check([balances, leverage, positions, orders, plans, protection].every(Array.isArray), '账户响应格式异常');
  const available = Number(balances.find(b => b.coin === 'USDT')?.availableBalance);
  const setting = leverage.find(row => row.symbolId === symbol || row.symbol === symbol);
  check(Number.isFinite(available) && setting && Number(setting.leverage) > 0, '无法核对 USDT 余额或该合约杠杆');
  const active = positions.filter(p => p.symbol === symbol && Number(p.position) !== 0);
  check(active.every(p => Number(p.position) > 0 && ['LONG', 'SHORT'].includes(p.side)), '持仓数量异常');
  return {
    available, leverage: Number(setting.leverage), marginType: setting.marginType,
    pending: orders.length + plans.length, protectionCount: protection.length,
    positions: active.map(p => ({
      direction: p.side, quantity: p.position, available: p.available, entry: p.avgPrice, pnl: p.unrealizedPnL,
      stops: protection.filter(o => o.symbol === symbol && o.positionSide === p.side &&
        o.side === (p.side === 'LONG' ? 'SELL' : 'BUY') && o.status === 'ORDER_NEW' &&
        o.stopType === 'FIXED_STOP' && o.type === 'STOP_PROFIT_LOSS_MARKET' && Number(o.origQty) >= Number(p.position))
        .map(o => ({ type: o.stopOrderType, price: o.stopPrice })),
    })),
  };
}

// Decimal arithmetic for price ticks, underlying lot increments and contract quantities.
const unit = 10n ** 18n;
function fixed(value) {
  const match = /^(\d{1,20})(?:\.(\d{1,18}))?$/.exec(String(value));
  check(match, '合约数值精度异常');
  return BigInt(match[1]) * unit + BigInt((match[2] ?? '').padEnd(18, '0'));
}
function decimal(n) {
  return (n / unit) + '.' + (n % unit).toString().padStart(18, '0').replace(/0+$/, '').padEnd(1, '0');
}
function gcd(a, b) { return b ? gcd(b, a % b) : a; }

export async function quote(api, symbol, clock = Date.now) {
  const [info, book] = await Promise.all([
    api('/api/v1/exchangeInfo'), api('/quote/v1/contract/ticker/bookTicker', { symbol }),
  ]);
  const spec = info.contracts?.find(c => c.symbol === symbol);
  const row = book.find(b => b.s === symbol);
  check(spec?.status === 'TRADING' && spec.marginToken === 'USDT' && spec.inverse === false, '合约不可交易');
  check(row && Number(row.a) >= Number(row.b) && Number(row.b) > 0 && Math.abs(clock() - Number(row.t)) < 15000,
    'Toobit 盘口缺失或过期，禁止开仓');
  return { spec, ask: row.a, bid: row.b };
}

export function entry({ spec, ask, bid }, direction, budget, stopPct, takePct) {
  const long = direction === 'LONG';
  const price = fixed(long ? ask : bid);
  const lot = spec.filters.find(f => f.filterType === 'LOT_SIZE');
  const filter = spec.filters.find(f => f.filterType === 'PRICE_FILTER');
  const tick = fixed(filter.tickSize);
  const mult = fixed(spec.contractMultiplier);
  const precision = fixed(spec.minTradePrecision);
  const step = fixed(lot.stepSize) * unit;
  check(price > 0n && tick > 0n && mult > 0n && precision > 0n && step > 0n, '合约规格无效');
  const increment = precision * step / gcd(precision * mult, step);
  const quantity = fixed(budget) * unit * unit / price / mult / increment * increment;
  const underlying = quantity * mult;
  const notional = underlying * price;
  const min = fixed(spec.filters.find(f => f.filterType === 'MIN_NOTIONAL')?.minNotional ?? 0);
  check(quantity > 0n && underlying >= fixed(lot.minQty) * unit && underlying <= fixed(lot.maxQty) * unit &&
    notional >= min * unit * unit, '预算换算后不符合 Toobit 最小或最大委托数量');
  const pct = (v, up) => price * (100n * unit + (up ? 1n : -1n) * fixed(v)) / (100n * unit);
  const sl = (pct(stopPct, !long) + (long ? tick - 1n : 0n)) / tick * tick;
  const tp = pct(takePct, long) / tick * tick;
  check((long ? sl < price && tp > price : sl > price && tp < price) &&
    [price, sl, tp].every(x => x > 0n && x % tick === 0n && x >= fixed(filter.minPrice) && x <= fixed(filter.maxPrice)),
    '止盈、止损或报价不满足价格精度与范围');
  return {
    symbol: spec.symbol, positionSide: direction, side: long ? 'BUY' : 'SELL',
    type: 'LIMIT', timeInForce: 'IOC', price: decimal(price), quantity: decimal(quantity),
    stopLoss: decimal(sl), takeProfit: decimal(tp), slOrderType: 'MARKET', tpOrderType: 'MARKET',
    slTriggerBy: 'CONTRACT_PRICE', tpTriggerBy: 'CONTRACT_PRICE',
  };
}
