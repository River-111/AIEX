import { randomUUID } from 'node:crypto';
import { account, check, entry, quote, v2 } from './exchange.mjs';
import { crossAt, ema, intervalSeconds } from '../../src/shared/ai-pro/paperSignal.ts';

const terminal = ['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED'];
const id = () => randomUUID().replaceAll('-', '');
const day = ms => new Date(ms).toISOString().slice(0, 10);
const positive = n => Number.isFinite(n) && n > 0;

async function signal(api, plan, now) {
  const { symbol, interval, fast, slow } = plan;
  const ms = intervalSeconds[interval] * 1000;
  const end = Math.floor(now / ms) * ms;
  if (end <= plan.armedAt || end <= plan.processed || now - end > 60000) return null;
  const data = await api('/quote/v1/klines', { symbol, interval, startTime: end - ms * 300, endTime: end - 1, limit: 300 });
  const bars = data.slice().sort((a, b) => Number(a[0]) - Number(b[0]));
  check(bars.length > slow && bars.every((b, i) => Number(b[0]) === end - (bars.length - i) * ms && Number(b[4]) > 0),
    'Toobit 已收盘 K 线不连续，停止授权');
  const prices = bars.map(b => Number(b[4]));
  plan.processed = end;
  return crossAt(ema(prices, fast), ema(prices, slow), bars.length - 1);
}

export function trading({ api, settings, read, write, clock = Date.now }) {
  const { symbols, maxOrder, maxDaily, maxLeverage, accountId } = settings;
  let proposal;
  let armed;
  let busy = false;
  let generation = 0;
  const history = read();
  function record(row) {
    write(row);
    history.push(row);
  }
  function last(symbol) { return history.findLast(r => r.symbol === symbol); }
  function dailyUsed() {
    return history.filter(r => r.status === 'SUBMITTING' && day(r.at) === day(clock()))
      .reduce((sum, r) => sum + r.budget, 0);
  }
  function receipt(row, result) {
    const { symbol, clientOrderId, positionSide, side, status, executedQty, avgPrice, orderId } = result ?? {};
    check(symbol === row.symbol && clientOrderId === row.clientId && side === row.order.side &&
      positionSide === row.order.positionSide && typeof status === 'string' && orderId, '订单回报不匹配');
    return { ...row, status, executedQty, avgPrice, orderId };
  }
  async function reconcile(symbol) {
    const row = last(symbol);
    if (!row || terminal.includes(row.status)) return row;
    try {
      const found = await api(v2 + 'order', { origClientOrderId: row.clientId });
      const update = receipt(row, found);
      if (row.status !== update.status || row.executedQty !== update.executedQty) record(update);
      return update;
    } catch {
      return { ...row, status: 'UNKNOWN' };
    }
  }
  async function snapshot(symbol) {
    const row = await reconcile(symbol);
    const state = await account(api, symbol);
    return { ...state, ...settings, symbol, dailyUsed: dailyUsed(), last: row, armed: armed && {
      symbol: armed.symbol, strategy: armed.strategy, until: armed.until, budget: armed.budget,
      fast: armed.fast, slow: armed.slow, interval: armed.interval, stopPct: armed.stopPct, takePct: armed.takePct,
    } };
  }
  function validate(plan) {
    check(symbols.includes(plan.symbol), '不在服务端实盘白名单');
    check(['LONG', 'SHORT', 'EMA'].includes(plan.direction), '方向无效');
    check(['OPEN', 'CLOSE'].includes(plan.action), '操作无效');
    if (plan.action === 'CLOSE') {
      check(plan.direction !== 'EMA', '请指定平仓方向');
      return;
    }
    check(positive(plan.budget) && plan.budget <= maxOrder && plan.budget + dailyUsed() <= maxDaily,
      '超出单笔或 UTC 当日累计委托限额');
    check(positive(plan.stopPct) && plan.stopPct < 100 && positive(plan.takePct) && plan.takePct < 100 &&
      Number.isInteger(plan.leverage) && plan.leverage >= 1 && plan.leverage <= maxLeverage, '杠杆或止盈止损参数无效');
    if (plan.direction === 'EMA') {
      check(Object.hasOwn(intervalSeconds, plan.interval) && Number.isInteger(plan.fast) && Number.isInteger(plan.slow) &&
        plan.fast >= 2 && plan.fast < plan.slow && plan.slow <= 200 && [1,8,24].includes(plan.hours), 'EMA 规则或授权时长无效');
    }
  }
  async function prepare(plan, direction = plan.direction, prior) {
    validate(plan);
    const { symbol, budget, leverage, stopPct, takePct } = plan;
    const row = await reconcile(symbol);
    check(!row || terminal.includes(row.status), '上笔委托待核对。请刷新交易所回报，切勿重复提交');
    const state = await account(api, symbol);
    if (plan.action === 'CLOSE') {
      const pos = state.positions.find(p => p.direction === direction);
      check(pos && Number.isFinite(Number(pos.available)) && Number(pos.available) > 0 && Number(pos.available) === Number(pos.quantity), '没有可全部平仓的仓位，请核查冻结数量');
      const order = { symbol, positionSide: direction, side: direction === 'LONG' ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(pos.available) };
      check(!prior || prior.quantity === order.quantity, '仓位已变化，请重新确认');
      return order;
    }
    check(!state.positions.length && !state.pending && !state.protectionCount, '已有同合约持仓或挂单，请先在 Toobit 核对处理');
    check(state.leverage === leverage && state.marginType === 'ISOLATED', '请在 Toobit 核对实际杠杆并设置逐仓模式');
    check(state.available >= budget / leverage + budget * 0.002, '可用余额不足以覆盖保证金及预留费用');
    const market = await quote(api, symbol, clock);
    if (direction === 'EMA') {
      for (const side of ['LONG','SHORT']) entry(market, side, budget, stopPct, takePct);
      return null;
    }
    const order = entry(market, direction, budget, stopPct, takePct);
    if (!prior) return order;
    // Never silently replace a manually approved limit, size or protection level.
    const price = Number(order.price);
    check(Math.abs(price / Number(prior.price) - 1) <= 0.002 &&
      price > Math.min(+prior.stopLoss, +prior.takeProfit) && price < Math.max(+prior.stopLoss, +prior.takeProfit),
      '价格已变化，请重新预览');
    check(order.quantity === prior.quantity && order.symbol === prior.symbol, '合约数量已变化，请重新预览');
    return prior;
  }

  async function submit(plan, order) {
    validate(plan);
    const clientId = id();
    const row = { accountId, symbol: plan.symbol, clientId, strategy: plan.strategy, at: clock(),
      action: plan.action, order, budget: plan.action === 'OPEN' ? plan.budget : 0, status: 'SUBMITTING' };
    record(row);
    try {
      const result = await api(v2 + 'order', { ...order, newClientOrderId: clientId }, 'POST');
      const response = receipt(row, result);
      record(response);
      return { receipt: response };
    } catch (error) {
      if (error.rejected) {
        record({ ...row, status: 'REJECTED' });
        throw error;
      }
      // A timeout can follow a fill. Keep the write-ahead record and only query by client id.
      return { receipt: { ...row, status: 'UNKNOWN' } };
    }
  }

  return async function handle(input) {
    const { op, symbol } = input;
    check(symbols.includes(symbol), '合约不在服务端白名单，请核对 TOOBIT_SYMBOLS');
    if (op === 'stop') {
      generation++;
      armed = proposal = undefined;
      return { stopped: true };
    }
    check(!busy, '上次操作仍在进行，请稍候');
    busy = true;
    const started = generation;
    try {
      if (armed && (armed.until <= clock() || clock() - armed.heartbeat > 45000)) armed = undefined;
      if (op === 'status') return await snapshot(symbol);
      if (op === 'tick') {
        const plan = armed;
        check(plan && plan.symbol === symbol && plan.id === input.id, '授权已结束或心跳超时，请重新核对');
        try {
          plan.heartbeat = clock();
          const direction = await signal(api, plan, clock());
          if (!direction) return { waiting: true };
          const order = await prepare(plan, direction);
          check(armed === plan && clock() < plan.until && clock() - plan.heartbeat < 45000 && clock() - plan.processed <= 60000, '授权或信号已失效');
          armed = undefined;
          return await submit(plan, order);
        } catch (error) {
          armed = undefined;
          throw error;
        }
      }
      check(!armed, '请先停止已有 EMA 授权');
      if (op === 'preview') {
        proposal = undefined;
        const { action, direction, budget, stopPct, takePct, leverage, interval, fast, slow, hours } = input;
        const plan = { symbol, action, direction, budget, stopPct, takePct, leverage, interval, fast, slow, hours,
          strategy: String(input.strategy ?? '').slice(0, 120), id: id() };
        const order = await prepare(plan);
        check(started === generation, '操作已停止');
        proposal = { ...plan, order, expires: clock() + 30000 };
        return proposal;
      }
      const approved = proposal;
      check(op === 'confirm' && approved && approved.symbol === symbol && input.id === approved.id &&
        input.confirm === 'TOOBIT ' + symbol, '无有效审批，请重新预览');
      proposal = undefined;
      check(clock() < approved.expires, '预览已过期');
      const order = await prepare(approved, approved.direction, approved.order);
      check(started === generation && clock() < approved.expires, '报价已过期，请重新预览');
      if (approved.direction !== 'EMA') return await submit(approved, order);
      const now = clock();
      armed = { ...approved, armedAt: now, heartbeat: now, processed: now, until: now + approved.hours * 3600000 };
      return { waiting: true, until: armed.until };
    } finally {
      busy = false;
    }
  };
}
