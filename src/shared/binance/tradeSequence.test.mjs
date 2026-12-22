import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('./tradeSequence.ts', import.meta.url))],
  bundle: true, platform: 'node', write: false,
});

const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { createLiveSequence, parseAggregate } = mod.exports;

test('large gaps pass immediately, stale and duplicate prints are ignored', () => {
  const received = [];
  const seq = createLiveSequence(t => received.push(t.id));
  for (const a of [1, 30000, 30000, 2, 30001]) {
    seq.push(parseAggregate({ a, p: '45', q: '1', T: 100 }));
  }
  assert.deepEqual(received, ['1', '30000', '30001']);
  assert.equal(parseAggregate({ a: 3, p: 'NaN', q: '1', T: 101 }), undefined);
});
