import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { charge, createCheckout, holdMinutes, paymentMode, verifyCheckout } from '../../src/utils/payments.js';

const realFetch = globalThis.fetch;
let calls;
let sessionStatus;

beforeEach(() => {
  process.env.PAYMENT_MODE = 'stripe'; process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.CLIENT_URL = 'http://localhost:5173';
  delete process.env.STRIPE_CURRENCY;
  calls = []; sessionStatus = 'paid';
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => (opts.method === 'POST' ? { id: 'cs_test_1', url: 'https://checkout.stripe.com/pay/cs_test_1' }
      : { id: 'cs_test_1', payment_status: sessionStatus, metadata: { kind: 'order', id: 'O1' }, amount_total: 150000, payment_intent: 'pi_9' }) };
  };
});
afterEach(() => { globalThis.fetch = realFetch; process.env.PAYMENT_MODE = 'simulated'; });

test('simulated mode succeeds and free orders cost nothing', async () => {
  process.env.PAYMENT_MODE = 'simulated';
  assert.match((await charge({ amount: 500 })).ref, /^SIM-[0-9A-F]{12}$/);
  assert.equal((await charge({ amount: 0 })).ref, 'FREE');
  assert.equal(holdMinutes(), 15);
});

test('card payments are refused in simulated-charge path when stripe mode is on', async () => {
  await assert.rejects(() => charge({ amount: 500 }), (e) => e.status === 400);
  assert.equal(paymentMode(), 'stripe');
  assert.equal(holdMinutes(), 35);          // Stripe sessions live at least 30 minutes
});

test('createCheckout sends the right form fields to Stripe', async () => {
  const s = await createCheckout({ amount: 1500, name: 'Tickets: Expo', email: 'a@b.com', kind: 'order', id: 'O1' });
  assert.equal(s.url, 'https://checkout.stripe.com/pay/cs_test_1');
  const { url, opts } = calls[0];
  assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(opts.headers.Authorization, 'Bearer sk_test_x');
  const p = new URLSearchParams(opts.body.toString());
  assert.equal(p.get('line_items[0][price_data][unit_amount]'), '150000');      // minor units
  assert.equal(p.get('line_items[0][price_data][currency]'), 'pkr');
  assert.equal(p.get('metadata[kind]'), 'order');
  assert.equal(p.get('metadata[id]'), 'O1');
  assert.ok(p.get('success_url').endsWith('session_id={CHECKOUT_SESSION_ID}'));
  assert.ok(p.get('cancel_url').includes('cancelled=1'));
  assert.ok(Number(p.get('expires_at')) - Date.now() / 1000 >= 30 * 60);
});

test('verifyCheckout accepts only a paid session for the same order and amount', async () => {
  assert.deepEqual(await verifyCheckout({ sessionId: 'cs_test_1', kind: 'order', id: 'O1', amount: 1500 }), { ok: true, ref: 'pi_9' });
  const reject = (args, status) => assert.rejects(() => verifyCheckout({ sessionId: 'cs_test_1', kind: 'order', id: 'O1', amount: 1500, ...args }), (e) => e.status === status);
  await reject({ amount: 1000 }, 400);          // wrong amount
  await reject({ id: 'O2' }, 400);              // belongs to another order
  await reject({ kind: 'booking' }, 400);       // belongs to another kind
  await reject({ sessionId: 'not-a-session' }, 400);
  await reject({ sessionId: undefined }, 400);
  sessionStatus = 'unpaid';
  await reject({}, 402);
});

test('Stripe errors become a clean 502 and a missing key a 500', async () => {
  globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: { message: 'Invalid API Key' } }) });
  await assert.rejects(() => createCheckout({ amount: 1, name: 'x', email: 'a@b.c', kind: 'order', id: '1' }), (e) => e.status === 502 && /Invalid API Key/.test(e.message));
  delete process.env.STRIPE_SECRET_KEY;
  await assert.rejects(() => createCheckout({ amount: 1, name: 'x', email: 'a@b.c', kind: 'order', id: '1' }), (e) => e.status === 500);
});
