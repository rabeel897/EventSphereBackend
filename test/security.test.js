import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { before, after, beforeEach, afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { V1, api, auth, startDb, stopDb, resetDb, registerUser, makeAdmin, makeOrganizer, createEvent } from './helpers.js';

before(startDb);
after(stopDb);
beforeEach(resetDb);

const uploaded = [];
afterEach(() => { while (uploaded.length) fs.rmSync(path.resolve('uploads', uploaded.pop()), { force: true }); });
const remember = (res) => (res.body.files || []).forEach((f) => uploaded.push(f.url.split('/').pop()));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const MP4 = Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);

describe('http hardening', () => {
  it('sends security headers and hides the framework', async () => {
    const res = await api().get(`${V1}/health`);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.ok(res.headers['x-frame-options'] || res.headers['content-security-policy']);
  });

  it('refuses huge JSON bodies', async () => {
    const res = await api().post(`${V1}/contact`).send({ name: 'a', email: 'a@b.com', message: 'x'.repeat(2 * 1024 * 1024) });
    assert.equal(res.status, 413);
  });

  it('only the configured web address may call the API from a browser (CORS)', async () => {
    const ok = await api().get(`${V1}/health`).set('Origin', 'http://localhost:5173');
    assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:5173');
    const evil = await api().get(`${V1}/health`).set('Origin', 'https://evil.example');
    assert.equal(evil.headers['access-control-allow-origin'], undefined);
  });

  it('unknown routes give a clean 404 JSON, errors do not leak stack traces', async () => {
    const res = await api().get(`${V1}/does-not-exist`);
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.equal(JSON.stringify(res.body).includes('node_modules'), false);
    const bad = await api().get(`${V1}/events/mine`).set(auth('x'));
    assert.equal(JSON.stringify(bad.body).includes('at '), false);
  });
});

describe('injection', () => {
  it('MongoDB operators in query strings do not crash or leak', async () => {
    const o = await makeOrganizer(); await createEvent(o.token);
    for (const qs of ['category[$ne]=x', 'q[$regex]=.*', 'organizer[$ne]=1', 'status[$gt]=', 'price[$where]=1', 'sort=$natural', 'page[$gt]=0', 'limit=999999999']) {
      const res = await api().get(`${V1}/events?${qs}`);
      assert.ok([200, 400].includes(res.status), `${qs} -> ${res.status}`);
    }
    // the operator must NOT act as a regex that matches everything
    const res = await api().get(`${V1}/events?q[$regex]=.*`);
    if (res.status === 200) assert.equal(res.body.items.length, 0, 'a $regex operator must never match every event');
  });

  it('regex characters in search boxes are treated as plain text', async () => {
    const o = await makeOrganizer(); await createEvent(o.token, { title: 'Tech (Expo) 2027' });
    assert.equal((await api().get(`${V1}/events?q=${encodeURIComponent('(Expo')}`)).status, 200);
    assert.equal((await api().get(`${V1}/events?q=${encodeURIComponent('.*')}`)).body.items.length, 0);
    assert.equal((await api().get(`${V1}/events?q=${encodeURIComponent('[')}`)).status, 200);
  });

  it('invalid ids give 400, not 500', async () => {
    const admin = await makeAdmin();
    for (const url of ['/events/abc/stalls', '/events/abc/sessions', '/admin/users/abc', '/analytics/event/abc']) {
      const res = await api().get(`${V1}${url}`).set(auth(admin.token));
      assert.ok([400, 404].includes(res.status), `${url} -> ${res.status}`);
    }
  });
});

describe('links typed by users (stored XSS)', () => {
  it('only http(s) websites are stored in profiles', async () => {
    const p = await registerUser('participant');
    const bad = await api().put(`${V1}/auth/me`).set(auth(p.token)).send({ profile: { website: 'javascript:alert(document.cookie)', socialLinks: { facebook: 'data:text/html,<script>1</script>', linkedin: 'https://linkedin.com/in/acme' } } });
    assert.equal(bad.status, 200);
    assert.equal(bad.body.user.profile.website, '');
    assert.equal(bad.body.user.profile.socialLinks.facebook, '');
    assert.equal(bad.body.user.profile.socialLinks.linkedin, 'https://linkedin.com/in/acme');
    const good = await api().put(`${V1}/auth/me`).set(auth(p.token)).send({ profile: { website: 'https://acme.com' } });
    assert.equal(good.body.user.profile.website, 'https://acme.com');
  });
});

describe('uploads', () => {
  it('a real image from a visitor is accepted (registration documents)', async () => {
    const res = await api().post(`${V1}/uploads`).attach('files', PNG, { filename: 'id.png', contentType: 'image/png' });
    remember(res);
    assert.equal(res.status, 201);
    assert.match(res.body.files[0].url, /\/uploads\/[a-f0-9]{32}\.png$/);
  });

  it('files that lie about their type are refused and deleted', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    for (const [name, type] of [['a.png', 'image/png'], ['b.jpg', 'image/jpeg'], ['c.pdf', 'application/pdf']]) {
      const res = await api().post(`${V1}/uploads`).attach('files', html, { filename: name, contentType: type });
      remember(res);
      assert.equal(res.status, 400, `${name} must be refused`);
    }
    const before = fs.readdirSync(path.resolve('uploads')).length;
    await api().post(`${V1}/uploads`).attach('files', html, { filename: 'again.png', contentType: 'image/png' });
    assert.equal(fs.readdirSync(path.resolve('uploads')).length, before, 'rejected files are removed from disk');
  });

  it('dangerous types are refused: html, svg, scripts, executables', async () => {
    for (const [name, type] of [['x.html', 'text/html'], ['x.svg', 'image/svg+xml'], ['x.js', 'application/javascript'], ['x.exe', 'application/octet-stream']]) {
      const res = await api().post(`${V1}/uploads`).attach('files', Buffer.from('data'), { filename: name, contentType: type });
      remember(res);
      assert.equal(res.status, 400, name);
    }
  });

  it('the stored name never comes from the user', async () => {
    const res = await api().post(`${V1}/uploads`).attach('files', PNG, { filename: '../../evil.php.png', contentType: 'image/png' });
    remember(res);
    assert.equal(res.status, 201);
    assert.doesNotMatch(res.body.files[0].url, /evil|php|\.\./);
  });

  it('visitors cannot upload videos or more than 3 files; logged-in users can upload videos', async () => {
    const vid = await api().post(`${V1}/uploads`).attach('files', MP4, { filename: 'v.mp4', contentType: 'video/mp4' });
    remember(vid);
    assert.equal(vid.status, 400);
    let req = api().post(`${V1}/uploads`);
    for (let i = 0; i < 4; i++) req = req.attach('files', PNG, { filename: `p${i}.png`, contentType: 'image/png' });
    const many = await req; remember(many);
    assert.equal(many.status, 400);

    const o = await makeOrganizer();
    const ok = await api().post(`${V1}/uploads`).set(auth(o.token)).attach('files', MP4, { filename: 'v.mp4', contentType: 'video/mp4' });
    remember(ok);
    assert.equal(ok.status, 201);
  });
});

describe('news posts', () => {
  it('an organizer cannot publish directly: the post waits for the admin', async () => {
    const o = await makeOrganizer(); const admin = await makeAdmin();
    const created = await api().post(`${V1}/blogs`).set(auth(o.token)).send({ title: 'Big news', content: 'Something happened at our event today.', type: 'news', status: 'published' });
    assert.equal(created.status, 201);
    assert.equal(created.body.blog.status, 'pending');
    assert.equal((await api().get(`${V1}/blogs`)).body.items.length, 0, 'not public yet');
    assert.equal((await api().get(`${V1}/blogs/${created.body.blog.slug}`)).status, 404, 'draft/pending not readable by the public');

    const upd = await api().put(`${V1}/blogs/${created.body.blog._id}`).set(auth(o.token)).send({ status: 'published', featured: true });
    assert.equal(upd.body.blog.status, 'pending', 'still pending after the organizer tries again');
    assert.equal(upd.body.blog.featured, false);

    assert.equal((await api().put(`${V1}/blogs/${created.body.blog._id}`).set(auth(admin.token)).send({ status: 'published' })).status, 200);
    assert.equal((await api().get(`${V1}/blogs`)).body.items.length, 1);
  });

  it('an organizer cannot edit another author\'s post or attach it to someone else\'s event', async () => {
    const a = await makeOrganizer(); const b = await makeOrganizer();
    const post = (await api().post(`${V1}/blogs`).set(auth(a.token)).send({ title: 'Mine', content: 'My own long enough content here.' })).body.blog;
    assert.equal((await api().put(`${V1}/blogs/${post._id}`).set(auth(b.token)).send({ title: 'Hijacked' })).status, 403);
    assert.equal((await api().delete(`${V1}/blogs/${post._id}`).set(auth(b.token))).status, 403);
    const evA = await createEvent(a.token);
    const res = await api().post(`${V1}/blogs`).set(auth(b.token)).send({ title: 'Spam', content: 'Writing about an event that is not mine.', event: evA._id });
    assert.equal(res.status, 403);
  });
});

describe('account deletion keeps the data consistent', () => {
  it('an organizer with events, or an attendee with upcoming tickets, cannot delete the account', async () => {
    const o = await makeOrganizer(); await createEvent(o.token);
    assert.equal((await api().delete(`${V1}/auth/me`).set(auth(o.token))).status, 400);
    const a = await registerUser('attendee'); const ev = (await api().get(`${V1}/events/mine`).set(auth(o.token))).body.items[0];
    await api().post(`${V1}/tickets/checkout`).set(auth(a.token)).send({ eventId: ev._id, items: [{ ticketType: 'Free', quantity: 1 }] });
    assert.equal((await api().delete(`${V1}/auth/me`).set(auth(a.token))).status, 400);
    const clean = await registerUser('attendee');
    assert.equal((await api().delete(`${V1}/auth/me`).set(auth(clean.token))).status, 200);
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(clean.token))).status, 401);
  });

  it('the last admin account cannot delete itself through the public endpoint', async () => {
    const admin = await makeAdmin();
    assert.equal((await api().delete(`${V1}/auth/me`).set(auth(admin.token))).status, 400);
  });
});
