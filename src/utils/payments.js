import { clientUrl } from './origins.js';
import crypto from 'crypto';
import { ApiError } from './ApiError.js';

export const paymentMode = () => process.env.PAYMENT_MODE || 'simulated';
// seconds-based hold: Stripe needs a checkout session to live at least 30 minutes
export const holdMinutes = () => (paymentMode() === 'stripe' ? 35 : 15);

/* ---------- simulated (project demo): every payment succeeds ---------- */
export async function charge({ amount }) {
  if (amount <= 0) return { ok: true, ref: 'FREE' };
  if (paymentMode() === 'simulated') return { ok: true, ref: `SIM-${crypto.randomBytes(6).toString('hex').toUpperCase()}` };
  throw new ApiError(400, 'Use the card payment page for this payment');
}

/* ---------- Stripe Checkout through the REST API (needs STRIPE_SECRET_KEY, PAYMENT_MODE=stripe) ---------- */
const STRIPE = 'https://api.stripe.com/v1';

// Stripe wants nested form fields like line_items[0][price_data][currency]=pkr
function toForm(obj) {
  const p = new URLSearchParams();
  const walk = (o, prefix) => {
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}[${k}]` : k;
      if (v && typeof v === 'object') walk(v, key);
      else if (v !== undefined && v !== null) p.append(key, String(v));
    }
  };
  walk(obj, '');
  return p;
}

async function stripe(method, path, body) {
  if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(500, 'Stripe is not configured on the server');
  const res = await fetch(`${STRIPE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: body ? toForm(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(502, data.error?.message || 'The payment provider returned an error');
  return data;
}

// kind: 'order' | 'booking'. The browser is sent to session.url and comes back to /payment/return
export async function createCheckout({ amount, name, email, kind, id }) {
  const base = `${clientUrl()}/payment/return?kind=${kind}&id=${id}`;
  const session = await stripe('POST', '/checkout/sessions', {
    mode: 'payment',
    success_url: `${base}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}&cancelled=1`,
    customer_email: email,
    client_reference_id: String(id),
    line_items: [{ quantity: 1, price_data: { currency: (process.env.STRIPE_CURRENCY || 'pkr').toLowerCase(), unit_amount: Math.round(amount * 100), product_data: { name } } }],
    metadata: { kind, id: String(id) },
    expires_at: Math.floor(Date.now() / 1000) + holdMinutes() * 60,
  });
  return { url: session.url, id: session.id };
}

// called when the user returns: never trust the browser, ask Stripe if the session was really paid
export async function verifyCheckout({ sessionId, kind, id, amount }) {
  if (!sessionId || !/^cs_/.test(sessionId)) throw new ApiError(400, 'Invalid payment session');
  const s = await stripe('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);
  if (s.payment_status !== 'paid') throw new ApiError(402, 'Payment was not completed');
  if (s.metadata?.kind !== kind || s.metadata?.id !== String(id)) throw new ApiError(400, 'This payment belongs to a different order');
  if (s.amount_total !== Math.round(amount * 100)) throw new ApiError(400, 'Paid amount does not match');
  return { ok: true, ref: s.payment_intent || s.id };
}
