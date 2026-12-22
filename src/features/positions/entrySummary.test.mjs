import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('./entrySummary.ts', import.meta.url))],
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  bundle: true, write: false, platform: 'node',
}).outputFiles[0].text;
const mod = { exports: {} };
new Function('module', bundle)(mod);
const { entrySummary } = mod.exports;

const fill = { action: 'OPEN_LONG', symbol: 'ETHUSDT', price: 100, size: 2, stopLoss: 98, takeProfit: 104 };
const decision = { confidence: 68, sizing: { method: 'risk' }, directionEvidence: ['买盘较强'] };
const trace = {
  trigger: { kind: '快讯', title: 'ETH ETF 获批', impact: 8.3 },
  automatic: { minimum: 65, signalMinimum: 7, orderType: 'MARKET' },
  scoring: ['DeepSeek 自评 68 分，取整并限制在 50–96 分，得到 68 分。', '模型评分说明 · 缺少持仓共识'],
};

test('model evidence, impact threshold and confidence threshold remain distinct', () => {
  const md = entrySummary({ ...fill, aiDecision: { ...decision, trace } });
  assert.match(md, /^## ETHUSDT · 模拟做多/);
  assert.match(md, /8.3\/10.*7 分/);
  assert.match(md, /自评 68 分.*缺少持仓共识.*高于.*65 分/);
  assert.match(md, /跌到.*98.00.*亏损 \*\*4.00 USDT\*\*/);
  assert.doesNotMatch(md, /68%/);
});

test('mixed signals, capped bonus and short position use the recorded direction', () => {
  const md = entrySummary({ ...fill, action: 'OPEN_SHORT', stopLoss: 102, takeProfit: 94,
    aiDecision: { ...decision, confidence: 96,
      directionEvidence: ['方向分 -3.80，低于 0，判为做空。动量 -1.000、盘口 0.700、信号 -3.5。'],
      trace: { automatic: { minimum: 82, orderType: 'LIMIT' },
        scoring: ['基础分 82', '', '得到 94 分', '最终 94 + 6（上限 96）= 96 分'] },
    },
  });
  assert.match(md, /限价单/);
  assert.match(md, /买单量更大.*偏空.*分歧.*触发信号对方向的影响最大/);
  assert.match(md, /82 分起算.*94 分.*最高为 96 分/);
  assert.match(md, /涨到.*亏损 \*\*4.00 USDT/);
});

test('one-click, missing scores and old records never borrow automatic settings', () => {
  const md = entrySummary({ ...fill, aiDecision: { ...decision, confidence: 72,
    trace: { scoring: ['模型未返回有效置信度，系统使用默认值 72 分。'] } } });
  assert.match(md, /默认的 72 分.*用户一键确认/);
  assert.match(entrySummary({ ...fill, aiDecision: decision }), /无法核对/);
  const legacy = entrySummary({ ...fill, note: '旧记录\n## **标题** [链接](url)', stopLoss: undefined });
  assert.doesNotMatch(legacy, /\n## \*\*标题|\[链接\]|置信度|预计亏损|undefined/);
});
