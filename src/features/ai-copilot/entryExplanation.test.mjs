import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const source = buildSync({
  entryPoints: [fileURLToPath(new URL('./entryExplanation.ts', import.meta.url))],
  alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
  bundle: true,
  write: false,
  platform: 'node',
}).outputFiles[0].text;
const mod = { exports: {} };
new Function('module', source)(mod);
const { entryExplanation } = mod.exports;
const position = (symbol) => ({ symbol, id: symbol + '-pos', side: 'SHORT', openedAt: 100 });
const fill = (p, reason) => ({
  symbol: p.symbol, positionId: p.id, action: 'OPEN_SHORT', timestamp: 100, id: reason,
  size: 1, price: 100, aiDecision: { directionEvidence: [reason], confidence: 72, planLabel: 'plan',
    sizing: { method: 'risk', riskBudgetUsd: 300, stopCap: 27 } },
});
const btc = position('BTCUSDT'), eth = position('ETHUSDT');
const account = { positions: [btc, eth], tradeHistory: [
  { ...fill(eth, '加仓信号'), timestamp: 200 }, fill(btc, 'ETF流出'), fill(eth, '放量跌破前低'),
] };
const ask = (selection, q = '持仓着笔为啥开空仓？', data = account) => entryExplanation(q, data, selection, 'zh');

test('two shorts require clarification without selection', () => {
  assert.match(ask({ selected: null }), /点选/);
});
test('explicit symbol overrides selection and original fill excludes adds', () => {
  const answer = ask({ selected: btc }, 'ETH 这笔为什么开空');
  assert.match(answer, /ETHUSDT.*开空/s);
  assert.match(answer, /放量跌破前低/);
  assert.match(answer, /27×/);
  assert.doesNotMatch(answer, /ETF流出|加仓信号|27%/);
});
test('history points at exact fill, even for additions', () => {
  assert.match(ask({ entryFillId: '加仓信号' }), /加仓信号/);
  assert.match(ask({ selected: btc }), /ETF流出/);
});
test('closed record and missing first fill never substitute another position', () => {
  assert.match(ask({ entryFillId: '放量跌破前低' }, undefined, { ...account, positions: [btc] }), /未关联/);
  assert.match(ask({ selected: eth }, undefined, { ...account, tradeHistory: account.tradeHistory.slice(0, 2) }), /没有找到/);
});
test('general and prospective questions keep normal routing', () => {
  assert.equal(ask({}, '现在应该开空吗，理由是什么'), undefined);
  assert.equal(ask({}, '帮我分析当前持仓的风险与止损位'), undefined);
});
test('missing named contract cannot fall back to selected BTC', () => {
  assert.match(ask({ selected: btc }, 'XRP为什么开空'), /没有找到/);
});

test('confidence questions use the selected fill and never reconstruct missing scores', () => {
  const q = '这笔信号置信度 68 是怎么算出来的？';
  assert.match(ask({ selected: btc }, q), /无法反推/);
  const entry = fill(eth, '发布数据');
  entry.aiDecision.confidence = 68;
  entry.aiDecision.trace = { engine: 'DeepSeek', direction: [], scoring: ['模型自评 68 分'] };
  assert.match(ask({ entryFillId: entry.id }, q, { positions: [], tradeHistory: [entry] }), /模型自评 68/);
});
