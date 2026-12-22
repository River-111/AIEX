import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { config } from './server.mjs';

const dir = join(homedir(), '.aiexchange');
const file = join(dir, 'toobit.env');

async function setup() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请在本地交互终端运行');
  if (existsSync(file)) throw new Error('已有配置，未覆盖。请在本机编辑 ' + file);
  let hidden = false;
  const output = new Writable({ write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  } });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  async function askSecret(label) {
    process.stdout.write(label + '（隐藏输入） ');
    hidden = true;
    const value = (await rl.question('')).trim();
    hidden = false;
    process.stdout.write('\n');
    if (!/^[A-Za-z0-9._+/=-]+$/.test(value)) throw new Error('密钥为空或格式无效');
    return value;
  }
  try {
    console.log('Toobit 真实 USDT 永续 · 建议使用独立账户、限制 IP，只开读取和合约交易权限。请勿开启提现。');
    const env = {
      TOOBIT_SYMBOLS: (await rl.question('允许的合约，英文逗号分隔，如 BTC-SWAP-USDT  ')).toUpperCase().split(',').map(s => s.trim()).join(','),
      TOOBIT_MAX_ORDER_USDT: String(Number(await rl.question('单笔开仓名义金额上限 USDT  '))),
      TOOBIT_MAX_DAILY_USDT: String(Number(await rl.question('每日累计开仓委托名义金额上限 USDT  '))),
      TOOBIT_MAX_LEVERAGE: String(Number(await rl.question('最大杠杆倍数  '))),
      TOOBIT_API_KEY: await askSecret('API Key'),
      TOOBIT_API_SECRET: await askSecret('API Secret'),
    };
    config(env);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, Object.entries(env).map(([k,v]) => k + '=' + v + '\n').join(''), { mode: 0o600, flag: 'wx' });
    console.log('已保存至 ' + file + '。请运行 npm run toobit 启动本机服务。尚未联网或下单。');
  } finally {
    rl.close();
  }
}
setup().catch(error => { console.error(error.message); process.exitCode = 1; });
