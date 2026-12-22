import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const bundle = buildSync({
  entryPoints: [fileURLToPath(new URL('./projectNews.ts', import.meta.url))],
  platform: 'node', bundle: true, write: false,
}).outputFiles[0].text;
const mod = { exports: {} };
new Function('module', 'exports', bundle)(mod, mod.exports);
const { recent, parseUniswapBlog } = mod.exports;

test('UNI reads dated articles on the project site, ignoring invalid metadata and external slugs', () => {
  const latestArticle = { title: 'Release', slug: 'protocol-v1', date: '2026-12-19T10:00:00-08:00' };
  const posts = [
    { ...latestArticle, slug: '//another.host' }, { ...latestArticle, date: 'unknown' },
    { ...latestArticle, title: 'Other post', slug: 'another-post' },
  ];
  const data = JSON.stringify({ props: { pageProps: { latestArticle, posts: { posts } } } });
  const entries = parseUniswapBlog('<script id="__NEXT_DATA__" type="application/json">' + data + '</script>');
  assert.deepEqual(entries.map(row => row.link), ['https://blog.uniswap.org/protocol-v1', 'https://blog.uniswap.org/another-post']);
  assert.equal(entries[0].publishedAt, Date.parse('2026-12-19T18:00:00Z'));
  assert.throws(() => parseUniswapBlog('<html/>'));
});

test('the seven-day feed excludes old, future, duplicate and non-article items, keeping the newest first', () => {
  const now = Date.parse('2026-12-20T20:00:00Z');
  const week = 7 * 86400000;
  const entry = (title, id, age) => ({ title, link: id && 'https://example.com/' + id, publishedAt: now - age });
  const items = [
    entry('Old', 'old', week + 1), entry('First', 'first', week), entry('Latest', 'last', 0),
    entry('Unlinked alert', '', 0), entry('Future', 'future', -1), entry('latest ', 'other', 1),
    entry('Same article', 'last', 2),
  ];
  assert.deepEqual(recent(items, now).map(row => row.title), ['Latest', 'First']);
});
