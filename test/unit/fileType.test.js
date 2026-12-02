import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sniffType } from '../../src/utils/fileType.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'es-sniff-'));
const write = (name, bytes) => { const p = path.join(tmp, name); fs.writeFileSync(p, Buffer.from(bytes)); return p; };
const pad = (arr) => [...arr, ...new Array(Math.max(0, 16 - arr.length)).fill(0)];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

test('recognises real file signatures', () => {
  assert.equal(sniffType(write('a.jpg', pad([0xff, 0xd8, 0xff, 0xe0]))), 'image/jpeg');
  assert.equal(sniffType(write('a.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(sniffType(write('a.gif', pad(ascii('GIF89a')))), 'image/gif');
  assert.equal(sniffType(write('a.webp', pad([...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP')]))), 'image/webp');
  assert.equal(sniffType(write('a.pdf', pad(ascii('%PDF-1.7\n')))), 'application/pdf');
  assert.equal(sniffType(write('a.mp4', pad([0, 0, 0, 0x20, ...ascii('ftypisom')]))), 'video/mp4');
  assert.equal(sniffType(write('a.webm', pad([0x1a, 0x45, 0xdf, 0xa3]))), 'video/webm');
});

test('fake files are not recognised (html / script / text pretending to be an image)', () => {
  assert.equal(sniffType(write('x.png', ascii('<html><script>alert(1)</script>'))), null);
  assert.equal(sniffType(write('y.jpg', ascii('console.log("hi")'))), null);
  assert.equal(sniffType(write('empty.pdf', [])), null);
  assert.equal(sniffType(write('svg.png', ascii('<svg xmlns="http://www.w3.org/2000/svg">'))), null);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
