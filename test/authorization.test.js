import './env.js';
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { V1, api, auth, startDb, stopDb, resetDb, registerUser, makeAdmin, makeOrganizer, createEvent, addStalls } from './helpers.js';

before(startDb);
after(stopDb);
beforeEach(resetDb);

describe('who may create and change events', () => {
  it('only organizers (and admins) can create events', async () => {
    const attendee = await registerUser('attendee');
    const participant = await registerUser('participant');
    for (const u of [attendee, participant]) {
      const res = await api().post(`${V1}/events`).set(auth(u.token)).send({ title: 'Nope' });
      assert.equal(res.status, 403);
    }
    assert.equal((await api().post(`${V1}/events`).send({ title: 'Nope' })).status, 401);
  });

  it('an organizer cannot touch another organizer\'s event (edit, status, delete, stalls, applications, attendees, analytics)', async () => {
    const a = await makeOrganizer();
    const b = await makeOrganizer();
    const ev = await createEvent(a.token);
    const id = ev._id;
    const checks = [
      api().put(`${V1}/events/${id}`).set(auth(b.token)).send({ title: 'Hacked' }),
      api().patch(`${V1}/events/${id}/status`).set(auth(b.token)).send({ status: 'cancelled' }),
      api().delete(`${V1}/events/${id}`).set(auth(b.token)),
      api().post(`${V1}/events/${id}/stalls`).set(auth(b.token)).send({ rows: 1, cols: 1, price: 1 }),
      api().get(`${V1}/stall-bookings/event/${id}`).set(auth(b.token)),
      api().get(`${V1}/tickets/event/${id}/attendees`).set(auth(b.token)),
      api().get(`${V1}/tickets/event/${id}/sales`).set(auth(b.token)),
      api().get(`${V1}/analytics/event/${id}`).set(auth(b.token)),
      api().post(`${V1}/events/${id}/sessions`).set(auth(b.token)).send({ title: 'x', location: 'y', startTime: new Date(), endTime: new Date(Date.now() + 1000) }),
    ];
    for (const r of await Promise.all(checks)) assert.equal(r.status, 403);
    const stillThere = await api().get(`${V1}/events/${ev.slug}`);
    assert.equal(stillThere.body.event.title, ev.title, 'event was not changed');
  });

  it('an organizer sees only their own events in /events/mine', async () => {
    const a = await makeOrganizer();
    const b = await makeOrganizer();
    await createEvent(a.token); await createEvent(a.token); await createEvent(b.token);
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(a.token))).body.items.length, 2);
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(b.token))).body.items.length, 1);
  });

  it('an admin can manage any event', async () => {
    const o = await makeOrganizer();
    const admin = await makeAdmin();
    const ev = await createEvent(o.token);
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(admin.token))).body.items.length, 1);
    const res = await api().patch(`${V1}/events/${ev._id}/status`).set(auth(admin.token)).send({ featured: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.event.featured, true);
  });

  it('organizers cannot feature events (admin only)', async () => {
    const o = await makeOrganizer();
    const ev = await createEvent(o.token);
    assert.equal((await api().patch(`${V1}/events/${ev._id}/status`).set(auth(o.token)).send({ featured: true })).status, 403);
    const put = await api().put(`${V1}/events/${ev._id}`).set(auth(o.token)).send({ featured: true });
    assert.equal(put.body.event.featured, false);
  });
});

describe('draft events are private', () => {
  it('hidden from the public list, detail, stalls and schedule; visible to the owner and admin', async () => {
    const o = await makeOrganizer();
    const other = await makeOrganizer();
    const admin = await makeAdmin();
    const draft = await createEvent(o.token, { status: 'draft' });
    await addStalls(o.token, draft._id);

    assert.equal((await api().get(`${V1}/events`)).body.items.length, 0);
    assert.equal((await api().get(`${V1}/events/${draft.slug}`)).status, 404);
    assert.equal((await api().get(`${V1}/events/${draft._id}/stalls`)).status, 404);
    assert.equal((await api().get(`${V1}/events/${draft._id}/sessions`)).status, 404);
    assert.equal((await api().get(`${V1}/events/${draft._id}/stalls`).set(auth(other.token))).status, 404, 'another organizer');

    assert.equal((await api().get(`${V1}/events/${draft.slug}`).set(auth(o.token))).status, 200);
    assert.equal((await api().get(`${V1}/events/${draft._id}/stalls`).set(auth(o.token))).status, 200);
    assert.equal((await api().get(`${V1}/events/${draft._id}/sessions`).set(auth(admin.token))).status, 200);
  });

  it('nobody can book a stall or buy a ticket for a draft event', async () => {
    const o = await makeOrganizer();
    const draft = await createEvent(o.token, { status: 'draft' });
    const stalls = await addStalls(o.token, draft._id);
    const p = await registerUser('participant');
    const a = await registerUser('attendee');
    assert.equal((await api().post(`${V1}/stall-bookings`).set(auth(p.token)).send({ eventId: draft._id, stallIds: [stalls[0]._id] })).status, 404);
    assert.equal((await api().post(`${V1}/tickets/checkout`).set(auth(a.token)).send({ eventId: draft._id, items: [{ ticketType: 'General', quantity: 1 }] })).status, 404);
  });
});

describe('role walls', () => {
  it('admin API is for admins only', async () => {
    const o = await makeOrganizer(); const a = await registerUser('attendee'); const p = await registerUser('participant');
    assert.equal((await api().get(`${V1}/admin/users`)).status, 401);
    for (const u of [o, a, p]) {
      assert.equal((await api().get(`${V1}/admin/users`).set(auth(u.token))).status, 403);
      assert.equal((await api().get(`${V1}/analytics/admin`).set(auth(u.token))).status, 403);
      assert.equal((await api().get(`${V1}/contact`).set(auth(u.token))).status, 403);
      assert.equal((await api().post(`${V1}/categories`).set(auth(u.token)).send({ name: 'X', type: 'event' })).status, 403);
    }
    const admin = await makeAdmin();
    assert.equal((await api().get(`${V1}/admin/users`).set(auth(admin.token))).status, 200);
  });

  it('only attendees buy tickets, only participants book stalls', async () => {
    const o = await makeOrganizer();
    const ev = await createEvent(o.token);
    const stalls = await addStalls(o.token, ev._id);
    const a = await registerUser('attendee'); const p = await registerUser('participant');
    assert.equal((await api().post(`${V1}/tickets/checkout`).set(auth(p.token)).send({ eventId: ev._id, items: [{ ticketType: 'General', quantity: 1 }] })).status, 403);
    assert.equal((await api().post(`${V1}/stall-bookings`).set(auth(a.token)).send({ eventId: ev._id, stallIds: [stalls[0]._id] })).status, 403);
  });

  it('attendees and participants cannot check tickets in', async () => {
    const a = await registerUser('attendee');
    assert.equal((await api().post(`${V1}/tickets/checkin`).set(auth(a.token)).send({ code: 'x' })).status, 403);
  });

  it('an organizer cannot approve organizers or change roles', async () => {
    const o = await makeOrganizer(); const pending = await registerUser('organizer');
    assert.equal((await api().patch(`${V1}/admin/organizers/${pending.user._id}/approval`).set(auth(o.token)).send({ approve: true })).status, 403);
    assert.equal((await api().patch(`${V1}/admin/users/${o.user._id}`).set(auth(o.token)).send({ role: 'admin' })).status, 403);
  });

  it('an admin cannot demote, block or delete themselves', async () => {
    const admin = await makeAdmin();
    assert.equal((await api().patch(`${V1}/admin/users/${admin.user._id}`).set(auth(admin.token)).send({ role: 'attendee' })).status, 400);
    assert.equal((await api().patch(`${V1}/admin/users/${admin.user._id}`).set(auth(admin.token)).send({ status: 'blocked' })).status, 400);
    assert.equal((await api().delete(`${V1}/admin/users/${admin.user._id}`).set(auth(admin.token))).status, 400);
  });

  it('approving an organizer lets them in', async () => {
    const admin = await makeAdmin();
    const pending = await registerUser('organizer');
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(pending.token))).status, 403);
    assert.equal((await api().patch(`${V1}/admin/organizers/${pending.user._id}/approval`).set(auth(admin.token)).send({ approve: true })).status, 200);
    assert.equal((await api().get(`${V1}/events/mine`).set(auth(pending.token))).status, 200);
  });
});

describe('private data stays private', () => {
  it('the public exhibitors list never shows verification documents', async () => {
    await registerUser('participant', { documents: ['/uploads/secret-id-card.pdf'] });
    const res = await api().get(`${V1}/exhibitors`);
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].profile.companyName, 'ACME Ltd');
    assert.equal(JSON.stringify(res.body).includes('secret-id-card'), false);
    assert.equal(res.body.items[0].email, undefined);
    assert.equal(res.body.items[0].phone, undefined);
  });

  it('conversations and notifications are only visible to their members', async () => {
    const a = await registerUser('attendee'); const p = await registerUser('participant'); const stranger = await registerUser('attendee');
    const start = await api().post(`${V1}/conversations/start`).set(auth(a.token)).send({ toUserId: p.user._id, text: 'Hello exhibitor' });
    assert.equal(start.status, 201);
    const id = start.body.conversation._id;
    assert.equal((await api().get(`${V1}/conversations/${id}/messages`).set(auth(p.token))).body.items.length, 1);
    assert.equal((await api().get(`${V1}/conversations/${id}/messages`).set(auth(stranger.token))).status, 404);
    assert.equal((await api().post(`${V1}/conversations/${id}/messages`).set(auth(stranger.token)).send({ text: 'spy' })).status, 404);
    assert.equal((await api().get(`${V1}/conversations`).set(auth(stranger.token))).body.items.length, 0);
    const mine = await api().get(`${V1}/notifications`).set(auth(stranger.token));
    assert.equal(mine.body.items.length, 0);
  });

  it('feedback and contact messages are not public', async () => {
    const a = await registerUser('attendee');
    assert.equal((await api().post(`${V1}/feedback`).set(auth(a.token)).send({ type: 'suggestion', message: 'Please add dark mode' })).status, 201);
    assert.equal((await api().get(`${V1}/feedback`).set(auth(a.token))).status, 403);
    assert.equal((await api().post(`${V1}/contact`).send({ name: 'Bob', email: 'bob@test.com', message: 'Hi there' })).status, 201);
    assert.equal((await api().get(`${V1}/contact`)).status, 401);
  });
});
