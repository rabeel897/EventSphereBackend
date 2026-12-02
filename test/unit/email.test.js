import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailHtml } from '../../src/utils/emailTemplate.js';
import { allowedOrigins, clientUrl } from '../../src/utils/origins.js';

test('emailHtml escapes everything that comes from users (no HTML injection in emails)', () => {
  const html = emailHtml({ title: '<img src=x onerror=alert(1)>', intro: 'a & b <b>', rows: [['Event', '"><script>x</script>']], buttonText: 'Go', buttonUrl: 'https://x.com/?a=1&b="2"' });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('a &amp; b &lt;b&gt;'));
  assert.ok(html.includes('href="https://x.com/?a=1&amp;b=&quot;2&quot;"'));
});

test('emailHtml works without optional parts', () => {
  const html = emailHtml({ title: 'Hi', intro: 'There' });
  assert.ok(html.includes('Hi') && html.includes('There'));
  assert.ok(!html.includes('<a href'));
});

test('CLIENT_URL can hold several origins; links use the first', () => {
  process.env.CLIENT_URL = 'https://site.com/, https://www.site.com ,';
  assert.deepEqual(allowedOrigins(), ['https://site.com', 'https://www.site.com']);
  assert.equal(clientUrl(), 'https://site.com');
  delete process.env.CLIENT_URL;
  assert.deepEqual(allowedOrigins(), []);
  assert.equal(clientUrl(), 'http://localhost:5173');
});
