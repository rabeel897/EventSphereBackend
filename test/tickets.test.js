import './env.js';
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Event, Ticket, TicketOrder } from './models.js';
import { V1, api, auth, startDb, stopDb, resetDb, registerUser, makeOrganizer, createEvent, statuses } from './helpers.js';

before(startDb);
after(stopDb);
beforeEach(resetDb);

const checkout = (token, eventId, items) => api().post(`${V1}/tickets/checkout`).set(auth(token)).send({ eventId, items });
const general = async (eventId) => (await Event.findById(eventId)).ticketTypes.find((t) => t.name === 'General');
const buyPaid = async (token, eventId, quantity = 2) => {
  const res = await checkout(token, eventId, [{ ticketType: 'General', quantity }]);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.order;
};

describe('buying tickets', () => {
  it('free tickets are confirmed at once and come with QR codes', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const res = await checkout(a.token, ev._id, [{ ticketType: 'Free', quantity: 2 }]);
    assert.equal(res.status, 201);
    assert.equal(res.body.requiresPayment, false);
    const mine = await api().get(`${V1}/tickets/mine`).set(auth(a.token));
    assert.equal(mine.body.items.length, 2);
    assert.match(mine.body.items[0].qr, /^data:image\/png;base64,/);
    assert.notEqual(mine.body.items[0].code, mine.body.items[1].code);
  });

  it('the price comes from the event, not from the request', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const res = await api().post(`${V1}/tickets/checkout`).set(auth(a.token)).send({ eventId: ev._id, items: [{ ticketType: 'General', quantity: 2, price: 1 }], total: 1 });
    assert.equal(res.body.order.total, 1000);
  });

  it('validates quantity and ticket type', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    for (const items of [[{ ticketType: 'General', quantity: 0 }], [{ ticketType: 'General', quantity: -3 }], [{ ticketType: 'VIP', quantity: 1 }], [{ ticketType: 'General', quantity: 11 }], []]) {
      assert.equal((await checkout(a.token, ev._id, items)).status, 400, JSON.stringify(items));
    }
  });

  it('never sells more tickets than exist, even when buyers arrive together', async () => {
    const org = await makeOrganizer();
    const ev = await createEvent(org.token, { ticketTypes: [{ name: 'General', price: 500, quantity: 5 }] });
    const buyers = await Promise.all(Array.from({ length: 3 }, () => registerUser('attendee')));
    const results = await Promise.all(buyers.map((b) => checkout(b.token, ev._id, [{ ticketType: 'General', quantity: 2 }])));
    assert.deepEqual(statuses(results), [201, 201, 409]);
    const t = await general(ev._id);
    assert.equal(t.sold, 4);
    assert.equal(t.remaining, 1);
  });

  it('a failed multi-line order gives back what it had already taken', async () => {
    const org = await makeOrganizer();
    const ev = await createEvent(org.token, { ticketTypes: [{ name: 'General', price: 500, quantity: 5 }, { name: 'VIP', price: 900, quantity: 1 }] });
    const a = await registerUser('attendee');
    const res = await checkout(a.token, ev._id, [{ ticketType: 'General', quantity: 2 }, { ticketType: 'VIP', quantity: 2 }]);
    assert.equal(res.status, 409);
    assert.equal((await general(ev._id)).remaining, 5, 'General seats must be back');
  });
});

describe('paying', () => {
  it('pay -> order confirmed -> exactly the bought number of tickets', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id, 3);
    assert.equal(order.status, 'pending');
    assert.ok(order.expiresAt);
    assert.equal((await api().post(`${V1}/tickets/orders/${order._id}/pay`).set(auth(a.token))).status, 200);
    assert.equal(await Ticket.countDocuments({ order: order._id }), 3);
    assert.equal((await TicketOrder.findById(order._id)).status, 'confirmed');
  });

  it('paying twice at the same moment still issues the tickets only once', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id, 2);
    await Promise.all(Array.from({ length: 3 }, () => api().post(`${V1}/tickets/orders/${order._id}/pay`).set(auth(a.token))));
    assert.equal(await Ticket.countDocuments({ order: order._id }), 2);
  });

  it('nobody can pay or cancel someone else\'s order', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token);
    const a = await registerUser('attendee'); const b = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id);
    assert.equal((await api().post(`${V1}/tickets/orders/${order._id}/pay`).set(auth(b.token))).status, 404);
    assert.equal((await api().post(`${V1}/tickets/orders/${order._id}/cancel`).set(auth(b.token))).status, 404);
    assert.equal((await api().get(`${V1}/tickets/orders/mine`).set(auth(b.token))).body.items.length, 0);
  });

  it('the Stripe confirm endpoint refuses when Stripe mode is off / the session is not real', async () => {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id);
    const res = await api().post(`${V1}/tickets/orders/${order._id}/confirm`).set(auth(a.token)).send({ sessionId: 'cs_fake' });
    assert.ok([400, 500, 502].includes(res.status));
    assert.equal(await Ticket.countDocuments({ order: order._id }), 0, 'no tickets without a verified payment');
  });
});

describe('cancelling', () => {
  it('cancelling an unpaid order twice at once gives the seats back only once', async () => {
    const org = await makeOrganizer();
    const ev = await createEvent(org.token, { ticketTypes: [{ name: 'General', price: 500, quantity: 5 }] });
    const a = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id, 2);
    assert.equal((await general(ev._id)).remaining, 3);
    const results = await Promise.all([api().post(`${V1}/tickets/orders/${order._id}/cancel`).set(auth(a.token)), api().post(`${V1}/tickets/orders/${order._id}/cancel`).set(auth(a.token))]);
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    const t = await general(ev._id);
    assert.equal(t.remaining, 5, 'not 7');
    assert.equal(t.sold, 0);
  });

  it('confirmed tickets can be cancelled early but not within 48 hours of the event', async () => {
    const org = await makeOrganizer(); const a = await registerUser('attendee');
    const early = await createEvent(org.token);
    const o1 = await buyPaid(a.token, early._id, 1);
    await api().post(`${V1}/tickets/orders/${o1._id}/pay`).set(auth(a.token));
    assert.equal((await api().post(`${V1}/tickets/orders/${o1._id}/cancel`).set(auth(a.token))).status, 200);
    assert.equal(await Ticket.countDocuments({ order: o1._id, status: 'valid' }), 0);

    const soon = await createEvent(org.token, { startDate: new Date(Date.now() + 24 * 36e5).toISOString(), endDate: new Date(Date.now() + 30 * 36e5).toISOString() });
    const o2 = await buyPaid(a.token, soon._id, 1);
    await api().post(`${V1}/tickets/orders/${o2._id}/pay`).set(auth(a.token));
    assert.equal((await api().post(`${V1}/tickets/orders/${o2._id}/cancel`).set(auth(a.token))).status, 400);
  });
});

describe('check-in', () => {
  async function paidTicket() {
    const org = await makeOrganizer(); const ev = await createEvent(org.token); const a = await registerUser('attendee');
    const order = await buyPaid(a.token, ev._id, 1);
    await api().post(`${V1}/tickets/orders/${order._id}/pay`).set(auth(a.token));
    const ticket = await Ticket.findOne({ order: order._id });
    return { org, ev, a, ticket };
  }

  it('the organizer checks a ticket in once', async () => {
    const { org, ticket } = await paidTicket();
    const first = await api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: ticket.code });
    assert.equal(first.status, 200);
    const again = await api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: ticket.code });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'ALREADY_CHECKED_IN');
  });

  it('two scanners reading the same QR at the same moment: only one succeeds', async () => {
    const { org, ticket } = await paidTicket();
    const results = await Promise.all(Array.from({ length: 4 }, () => api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: ticket.code })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 3);
  });

  it('unknown codes, cancelled tickets and other organizers are refused', async () => {
    const { org, ticket } = await paidTicket();
    const stranger = await makeOrganizer();
    assert.equal((await api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: 'not-a-ticket' })).status, 404);
    assert.equal((await api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: { $ne: '' } })).status, 404, 'operators are not allowed in the code');
    assert.equal((await api().post(`${V1}/tickets/checkin`).set(auth(stranger.token)).send({ code: ticket.code })).status, 403);
    await Ticket.updateOne({ _id: ticket._id }, { status: 'cancelled' });
    assert.equal((await api().post(`${V1}/tickets/checkin`).set(auth(org.token)).send({ code: ticket.code })).status, 404);
  });
});
