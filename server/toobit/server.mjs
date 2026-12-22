import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toobit, check } from './exchange.mjs';
import { trading } from './trading.mjs';

export const port = 17839;
const origins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
export function gateway(handle, token) {
  return createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    const origin = req.headers.origin;
    if (req.headers.host !== '127.0.0.1:' + port || !origins.has(origin) || req.url !== '/trade') {
      return send(403, { error: '仅限本机交易台' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    if (req.method === 'OPTIONS') return send(200, {});
    const auth = Buffer.from(req.headers.authorization ?? '');
    const expected = Buffer.from('Bearer ' + token);
    if (req.method !== 'POST' || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      return send(401, { error: '连接码无效，请使用本机实盘服务当前显示的连接码' });
    }
    if (req.headers['content-type'] !== 'application/json' || !(Number(req.headers['content-length']) <= 4096)) {
      return send(400, { error: '请求格式无效' });
    }
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) body += chunk;
      const result = await handle(JSON.parse(body));
      send(200, result);
    } catch (error) {
      send(400, { error: error.name === 'Error' && !error.code ? error.message : '实盘服务异常，请核对交易所订单与本地流水' });
    }
  });
}

export function config(env) {
  const key = env.TOOBIT_API_KEY?.trim();
  const secret = env.TOOBIT_API_SECRET?.trim();
  check(key && secret, '缺少 TOOBIT_API_KEY / TOOBIT_API_SECRET，请在 ~/.aiexchange/toobit.env 中配置');
  const symbols = (env.TOOBIT_SYMBOLS || '').split(',').map(s => s.trim());
  check(symbols.every(s => /^[A-Z0-9]{1,25}-SWAP-USDT$/.test(s)), '请指定 TOOBIT_SYMBOLS，如 BTC-SWAP-USDT');
  const maxOrder = Number(env.TOOBIT_MAX_ORDER_USDT);
  const maxDaily = Number(env.TOOBIT_MAX_DAILY_USDT);
  const maxLeverage = Number(env.TOOBIT_MAX_LEVERAGE);
  check(maxOrder > 0 && maxDaily >= maxOrder && Number.isFinite(maxDaily) && Number.isInteger(maxLeverage) &&
    maxLeverage > 0 && maxLeverage <= 20, '请配置单笔、每日累计委托金额上限和最大杠杆（1–20）');
  const accountId = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return { key, secret, settings: { symbols, maxOrder, maxDaily, maxLeverage, accountId } };
}

function start() {
  const home = join(homedir(), '.aiexchange');
  const file = join(home, 'toobit.env');
  if (existsSync(file)) {
    check(!(statSync(file).mode & 0o077), '请先运行 chmod 600 ~/.aiexchange/toobit.env');
    process.loadEnvFile(file);
  }
  const { key, secret, settings } = config(process.env);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const journal = join(home, 'orders-' + settings.accountId + '.jsonl');
  const handle = trading({
    api: toobit({ key, secret }), settings,
    read: () => existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : [],
    write: row => appendFileSync(journal, JSON.stringify(row) + '\n', { mode: 0o600, flush: true }),
  });
  const token = randomBytes(24).toString('base64url');
  gateway(handle, token).listen(port, '127.0.0.1', () => {
    console.log('Toobit USDT-M 实盘服务 · 仅本机 · 请勿分享本次连接码\n' + token);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { start(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
