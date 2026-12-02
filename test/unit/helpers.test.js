import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertId, cleanUrl, escapeRegex, pageParams, pageResult, pick } from '../../src/utils/helpers.js';

test('cleanUrl keeps only real http(s) links', () => {
  assert.equal(cleanUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(cleanUrl('  http://example.com  '), 'http://example.com');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', '//evil.com', 'ftp://x.com', 'https://a.com/<script>', "https://a.com/'onmouseover='x", '', null, undefined, 42, {}]) {
    assert.equal(cleanUrl(bad), '', `should reject ${String(bad)}`);
  }
  assert.ok(cleanUrl(`https://a.com/${'x'.repeat(500)}`).length <= 300);
});

test('escapeRegex neutralises regex characters (no ReDoS / injection through search boxes)', () => {
  const re = new RegExp(escapeRegex('a.b*c(d)[e]+?^$|\\'), 'i');
  assert.ok(re.test('a.b*c(d)[e]+?^$|\\'));
  assert.ok(!re.test('aXbbbc'));
  assert.equal(escapeRegex('.*'), '\\.\\*');
});

test('pageParams clamps page and limit', () => {
  assert.deepEqual(pageParams({}), { page: 1, limit: 12, skip: 0 });
  assert.deepEqual(pageParams({ page: '3', limit: '10' }), { page: 3, limit: 10, skip: 20 });
  assert.equal(pageParams({ limit: '100000' }).limit, 100);
  assert.equal(pageParams({ limit: '-5' }).limit, 1);
  assert.equal(pageParams({ page: 'abc' }).page, 1);
  assert.equal(pageParams({ page: ['1', '2'] }).page, 1);           // ?page=1&page=2 (parameter pollution)
  assert.deepEqual(pageResult(['a'], 25, { page: 2, limit: 10 }), { items: ['a'], total: 25, page: 2, limit: 10, pages: 3 });
});

test('assertId accepts only 24-hex ids', () => {
  assert.doesNotThrow(() => assertId('507f1f77bcf86cd799439011'));
  for (const bad of ['123', 'zzzzzzzzzzzzzzzzzzzzzzzz', { $gt: '' }, ['507f1f77bcf86cd799439011'], null, undefined, '507f1f77bcf86cd79943901']) {
    assert.throws(() => assertId(bad), (e) => e.status === 400);
  }
});

test('pick only copies the listed keys (mass-assignment protection)', () => {
  const body = { name: 'A', role: 'admin', status: 'active', $where: '1' };
  assert.deepEqual(pick(body, ['name']), { name: 'A' });
  assert.deepEqual(pick(body, ['name', 'missing']), { name: 'A' });
  assert.deepEqual(pick({}, ['x']), {});
});
