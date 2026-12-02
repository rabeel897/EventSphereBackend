import './env.js';
import crypto from 'node:crypto';
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import User from '../src/models/User.js';
import { V1, PASSWORD, api, auth, startDb, stopDb, resetDb, registerUser, makeOrganizer, sleep } from './helpers.js';

before(startDb);
after(stopDb);
beforeEach(resetDb);

const base = { name: 'Sara Ali', password: PASSWORD, role: 'attendee', confirmRole: true, consent: true };

describe('registration', () => {
  it('attendee is active, organizer is pending until an admin approves', async () => {
    const a = await registerUser('attendee');
    assert.equal(a.user.status, 'active');
    const o = await registerUser('organizer');
    assert.equal(o.user.status, 'pending');
  });

  it('refuses to create an admin (or any unknown role)', async () => {
    for (const role of ['admin', 'superuser', '']) {
      const res = await api().post(`${V1}/auth/register`).send({ ...base, email: `x${role}@test.com`, role });
      assert.equal(res.status, 400, `role "${role}" must be rejected`);
    }
    assert.equal(await User.countDocuments({ role: 'admin' }), 0);
  });

  it('cannot self-approve by sending extra fields', async () => {
    const o = await registerUser('organizer', { status: 'active', emailVerified: true, role: 'organizer', loginAttempts: 0 });
    assert.equal(o.user.status, 'pending');
    assert.equal(o.user.emailVerified, false);
  });

  it('requires the role confirmation and the consent', async () => {
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'a@test.com', confirmRole: false })).status, 400);
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'b@test.com', consent: false })).status, 400);
  });

  it('rejects weak passwords and bad emails', async () => {
    for (const password of ['short1', 'abcdefgh', '12345678']) {
      assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'w@test.com', password })).status, 400, password);
    }
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'not-an-email' })).status, 400);
  });

  it('rejects a javascript: website', async () => {
    const res = await api().post(`${V1}/auth/register`).send({ ...base, email: 'p@test.com', role: 'participant', companyName: 'X', website: 'javascript:alert(1)' });
    assert.equal(res.status, 400);
  });

  it('participants need a company name, organizers an organization name', async () => {
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'c@test.com', role: 'participant' })).status, 400);
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: 'd@test.com', role: 'organizer' })).status, 400);
  });

  it('refuses a duplicate email and never returns secrets', async () => {
    const a = await registerUser('attendee');
    assert.equal((await api().post(`${V1}/auth/register`).send({ ...base, email: a.email })).status, 409);
    for (const k of ['password', 'verifyToken', 'resetToken', 'loginAttempts', 'lockUntil']) assert.equal(a.user[k], undefined, k);
  });
});

describe('login', () => {
  it('works, and wrong password / unknown email give the same message', async () => {
    const u = await registerUser('attendee');
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD })).status, 200);
    const wrong = await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Wrong@12345' });
    const unknown = await api().post(`${V1}/auth/login`).send({ email: 'nobody@test.com', password: 'Wrong@12345' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.message, unknown.body.message);
  });

  it('locks the account after 8 wrong passwords, even for the right password', async () => {
    const u = await registerUser('attendee');
    for (let i = 0; i < 8; i++) assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Wrong@12345' })).status, 401);
    const locked = await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.code, 'LOCKED');
  });

  it('a successful login resets the failed-attempt counter', async () => {
    const u = await registerUser('attendee');
    for (let i = 0; i < 5; i++) await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Wrong@12345' });
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD })).status, 200);
    for (let i = 0; i < 5; i++) await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Wrong@12345' });
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD })).status, 200, 'only 5 failures since the last success');
  });

  it('MongoDB operators in the body are rejected', async () => {
    await registerUser('attendee');
    const res = await api().post(`${V1}/auth/login`).send({ email: { $gt: '' }, password: { $gt: '' } });
    assert.equal(res.status, 400);
  });

  it('blocked and rejected accounts cannot log in', async () => {
    const u = await registerUser('attendee');
    await User.updateOne({ _id: u.user._id }, { status: 'blocked' });
    const res = await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'BLOCKED');
    await User.updateOne({ _id: u.user._id }, { status: 'rejected' });
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: PASSWORD })).status, 403);
  });

  it('a pending organizer can log in but cannot use organizer features', async () => {
    const o = await registerUser('organizer');
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: o.email, password: PASSWORD })).status, 200);
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(o.token))).status, 200);
    const res = await api().get(`${V1}/events/mine`).set(auth(o.token));
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'PENDING_APPROVAL');
  });
});

describe('tokens and passwords', () => {
  it('no token / garbage token / blocked user / deleted user are all refused', async () => {
    assert.equal((await api().get(`${V1}/auth/me`)).status, 401);
    assert.equal((await api().get(`${V1}/auth/me`).set(auth('garbage.token.value'))).status, 401);
    const u = await registerUser('attendee');
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(u.token))).status, 200);
    await User.updateOne({ _id: u.user._id }, { status: 'blocked' });
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(u.token))).status, 403);
    await User.deleteOne({ _id: u.user._id });
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(u.token))).status, 401);
  });

  it('a token signed with another secret is refused', async () => {
    const { default: jwt } = await import('jsonwebtoken');
    const u = await registerUser('attendee');
    const forged = jwt.sign({ id: u.user._id, role: 'admin' }, 'some-other-secret-some-other-secret');
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(forged))).status, 401);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ id: u.user._id, role: 'admin' })).toString('base64url')}.`;
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(none))).status, 401, 'alg=none must be refused');
  });

  it('changing the password logs out old tokens and returns a fresh working one', async () => {
    const u = await registerUser('attendee');
    await sleep(2100);                      // tokens issued in the same second as the change are kept on purpose
    const res = await api().put(`${V1}/auth/change-password`).set(auth(u.token)).send({ currentPassword: PASSWORD, newPassword: 'Brand@New123' });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(u.token))).status, 401, 'old token must stop working');
    assert.equal((await api().get(`${V1}/auth/me`).set(auth(res.body.token))).status, 200, 'new token works');
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Brand@New123' })).status, 200);
  });

  it('the current password is required to change it', async () => {
    const u = await registerUser('attendee');
    const res = await api().put(`${V1}/auth/change-password`).set(auth(u.token)).send({ currentPassword: 'Wrong@12345', newPassword: 'Brand@New123' });
    assert.equal(res.status, 400);
  });

  it('forgot-password answers the same for known and unknown emails', async () => {
    const u = await registerUser('attendee');
    const known = await api().post(`${V1}/auth/forgot-password`).send({ email: u.email });
    const unknown = await api().post(`${V1}/auth/forgot-password`).send({ email: 'nobody@test.com' });
    assert.equal(known.status, 200);
    assert.deepEqual(known.body, unknown.body);
  });

  it('a reset link works once and expires', async () => {
    const u = await registerUser('attendee');
    const raw = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    await User.updateOne({ _id: u.user._id }, { resetToken: hash, resetExpires: new Date(Date.now() + 60000) });
    assert.equal((await api().post(`${V1}/auth/reset-password/${raw}`).send({ password: 'Reset@12345' })).status, 200);
    assert.equal((await api().post(`${V1}/auth/reset-password/${raw}`).send({ password: 'Again@12345' })).status, 400, 'second use');
    assert.equal((await api().post(`${V1}/auth/login`).send({ email: u.email, password: 'Reset@12345' })).status, 200);

    const raw2 = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: u.user._id }, { resetToken: crypto.createHash('sha256').update(raw2).digest('hex'), resetExpires: new Date(Date.now() - 1000) });
    assert.equal((await api().post(`${V1}/auth/reset-password/${raw2}`).send({ password: 'Late@12345' })).status, 400, 'expired');
  });

  it('profile updates cannot change role or status (mass assignment)', async () => {
    const u = await registerUser('attendee');
    const res = await api().put(`${V1}/auth/me`).set(auth(u.token)).send({ name: 'New Name', role: 'admin', status: 'blocked', emailVerified: true, email: 'hacker@test.com' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'New Name');
    assert.equal(res.body.user.role, 'attendee');
    assert.equal(res.body.user.status, 'active');
    assert.equal(res.body.user.emailVerified, false);
    assert.equal(res.body.user.email, u.email);
  });

  it('only organizers who are approved can use the organizer panel API', async () => {
    const o = await makeOrganizer();
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(o.token))).status, 200);
  });
});
