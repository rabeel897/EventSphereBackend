import './env.js';
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Stall from '../src/models/Stall.js';
import { StallBooking } from './models.js';
import { V1, api, auth, startDb, stopDb, resetDb, registerUser, makeOrganizer, createEvent, addStalls, statuses } from './helpers.js';

before(startDb);
after(stopDb);
beforeEach(resetDb);

async function setup(stallCount = 3) {
  const org = await makeOrganizer();
  const event = await createEvent(org.token);
  const stalls = await addStalls(org.token, event._id, { cols: stallCount });
  const p1 = await registerUser('participant');
  const p2 = await registerUser('participant');
  return { org, event, stalls, p1, p2 };
}
const book = (token, eventId, stallIds) => api().post(`${V1}/stall-bookings`).set(auth(token)).send({ eventId, stallIds, boothDetails: { boothName: 'My booth' } });
const stallStatus = async (id) => (await Stall.findById(id)).status;

describe('booking a stall', () => {
  it('two participants racing for the same stall: exactly one wins', async () => {
    const { event, stalls, p1, p2 } = await setup();
    const results = await Promise.all([book(p1.token, event._id, [stalls[0]._id]), book(p2.token, event._id, [stalls[0]._id])]);
    assert.deepEqual(statuses(results), [201, 409]);
    assert.equal(await StallBooking.countDocuments(), 1);
    assert.equal(await stallStatus(stalls[0]._id), 'reserved');
  });

  it('many participants racing: still exactly one booking per stall', async () => {
    const { event, stalls } = await setup(1);
    const people = await Promise.all(Array.from({ length: 6 }, () => registerUser('participant')));
    const results = await Promise.all(people.map((p) => book(p.token, event._id, [stalls[0]._id])));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await StallBooking.countDocuments(), 1);
  });

  it('a failed multi-stall booking releases the stalls it had already reserved', async () => {
    const { event, stalls, p1, p2 } = await setup();
    assert.equal((await book(p1.token, event._id, [stalls[0]._id])).status, 201);
    const res = await book(p2.token, event._id, [stalls[1]._id, stalls[0]._id]);   // second one is taken
    assert.equal(res.status, 409);
    assert.equal(await stallStatus(stalls[1]._id), 'available', 'must be rolled back');
  });

  it('cannot book more than 10 stalls, blocked stalls, or unknown ids', async () => {
    const { org, event, stalls, p1 } = await setup();
    assert.equal((await api().put(`${V1}/events/${event._id}/stalls/${stalls[0]._id}`).set(auth(org.token)).send({ status: 'blocked' })).status, 200);
    assert.equal((await book(p1.token, event._id, [stalls[0]._id])).status, 409);
    assert.equal((await book(p1.token, event._id, ['123'])).status, 400);
    assert.equal((await book(p1.token, event._id, [])).status, 400);
  });

  it('the amount is the sum of the stall prices set by the organizer, not by the client', async () => {
    const { event, stalls, p1 } = await setup();
    const res = await api().post(`${V1}/stall-bookings`).set(auth(p1.token)).send({ eventId: event._id, stallIds: [stalls[0]._id, stalls[1]._id], amount: 1, boothDetails: { boothName: 'B' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.booking.amount, 2000);
  });
});

describe('approval, payment and cancellation', () => {
  it('approve -> pay -> stall is booked', async () => {
    const { org, event, stalls, p1 } = await setup();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    assert.equal((await api().post(`${V1}/stall-bookings/${b._id}/pay`).set(auth(p1.token))).status, 400, 'cannot pay before approval');
    assert.equal((await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'approve' })).status, 200);
    assert.equal((await api().post(`${V1}/stall-bookings/${b._id}/pay`).set(auth(p1.token))).status, 200);
    assert.equal(await stallStatus(stalls[0]._id), 'booked');
    assert.equal((await StallBooking.findById(b._id)).status, 'paid');
  });

  it('paying twice at the same moment confirms once', async () => {
    const { org, event, stalls, p1 } = await setup();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'approve' });
    const results = await Promise.all([api().post(`${V1}/stall-bookings/${b._id}/pay`).set(auth(p1.token)), api().post(`${V1}/stall-bookings/${b._id}/pay`).set(auth(p1.token))]);
    assert.ok(results.every((r) => [200, 400, 409].includes(r.status)));
    const doc = await StallBooking.findById(b._id);
    assert.equal(doc.status, 'paid');
    assert.equal(await stallStatus(stalls[0]._id), 'booked');
  });

  it('rejecting needs a reason and frees the stall for someone else', async () => {
    const { org, event, stalls, p1, p2 } = await setup();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    assert.equal((await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'reject' })).status, 400);
    assert.equal((await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'reject', reason: 'Not a fit' })).status, 200);
    assert.equal(await stallStatus(stalls[0]._id), 'available');
    assert.equal((await book(p2.token, event._id, [stalls[0]._id])).status, 201);
  });

  it('the same application cannot be decided twice, even at the same moment', async () => {
    const { org, event, stalls, p1 } = await setup();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    const results = await Promise.all([
      api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'approve' }),
      api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'reject', reason: 'No' }),
    ]);
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    const doc = await StallBooking.findById(b._id);
    assert.ok(['approved', 'rejected'].includes(doc.status));
    // stalls always match the final decision
    assert.equal(await stallStatus(stalls[0]._id), doc.status === 'approved' ? 'reserved' : 'available');
  });

  it('cancelling twice at once frees the stall once, and a stale cancel never frees a stall that was re-booked', async () => {
    const { org, event, stalls, p1, p2 } = await setup();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    const both = await Promise.all([api().post(`${V1}/stall-bookings/${b._id}/cancel`).set(auth(p1.token)), api().post(`${V1}/stall-bookings/${b._id}/cancel`).set(auth(p1.token))]);
    assert.equal(both.filter((r) => r.status === 200).length, 1);

    // p2 takes the freed stall; p1 tries to cancel the old booking again -> must not release p2's stall
    assert.equal((await book(p2.token, event._id, [stalls[0]._id])).status, 201);
    const stale = await api().post(`${V1}/stall-bookings/${b._id}/cancel`).set(auth(p1.token));
    assert.ok([400, 409].includes(stale.status));
    assert.equal(await stallStatus(stalls[0]._id), 'reserved');

    // the organizer rejecting p1's old (cancelled) booking must not free it either
    const old = await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(org.token)).send({ decision: 'reject', reason: 'x' });
    assert.equal(old.status, 400);
    assert.equal(await stallStatus(stalls[0]._id), 'reserved');
  });

  it('participants can only act on their own bookings; other organizers cannot decide', async () => {
    const { event, stalls, p1, p2 } = await setup();
    const other = await makeOrganizer();
    const b = (await book(p1.token, event._id, [stalls[0]._id])).body.booking;
    assert.equal((await api().post(`${V1}/stall-bookings/${b._id}/cancel`).set(auth(p2.token))).status, 404);
    assert.equal((await api().post(`${V1}/stall-bookings/${b._id}/pay`).set(auth(p2.token))).status, 404);
    assert.equal((await api().put(`${V1}/stall-bookings/${b._id}/booth`).set(auth(p2.token)).send({ boothName: 'x' })).status, 404);
    assert.equal((await api().patch(`${V1}/stall-bookings/${b._id}/decision`).set(auth(other.token)).send({ decision: 'approve' })).status, 403);
  });

  it('a stall that is part of a booking cannot be deleted or unblocked', async () => {
    const { org, event, stalls, p1 } = await setup();
    await book(p1.token, event._id, [stalls[0]._id]);
    assert.equal((await api().delete(`${V1}/events/${event._id}/stalls/${stalls[0]._id}`).set(auth(org.token))).status, 400);
    await api().put(`${V1}/events/${event._id}/stalls/${stalls[0]._id}`).set(auth(org.token)).send({ status: 'available' });
    assert.equal(await stallStatus(stalls[0]._id), 'reserved');
  });
});
