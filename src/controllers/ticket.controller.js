import { clientUrl } from '../utils/origins.js';
import QRCode from 'qrcode';
import crypto from 'crypto';
import Event from '../models/Event.js';
import { TicketOrder, Ticket } from '../models/Ticket.js';
import { AnalyticsEvent } from '../models/Misc.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { assertId } from '../utils/helpers.js';
import { loadManagedEvent } from '../utils/eventAccess.js';
import { charge, createCheckout, holdMinutes, paymentMode, verifyCheckout } from '../utils/payments.js';
import { emailHtml } from '../utils/emailTemplate.js';
import { sendMail } from '../utils/mailer.js';
import { notify } from '../utils/notify.js';
import { emitToEvent } from '../sockets/index.js';

const MAX_PER_ORDER = 10;

// give seats back (used by cancel and by the expiry job)
export async function releaseInventory(order) {
  for (const it of order.items)
    await Event.updateOne({ _id: order.event, 'ticketTypes.name': it.ticketType },
      { $inc: { 'ticketTypes.$.remaining': it.quantity, 'ticketTypes.$.sold': -it.quantity } });
}

async function confirmOrder(order, user, payRef) {
  // Atomic claim: only ONE request can turn a pending order into confirmed.
  // (double click, page reload on the payment return page, two tabs...) - the others get 0 and create nothing.
  const claimed = await TicketOrder.findOneAndUpdate({ _id: order._id, status: 'pending' }, { $set: { status: 'confirmed', paymentStatus: 'paid', paymentRef: payRef } }, { new: true });
  if (!claimed) return 0;
  order = claimed;
  const docs = [];
  for (const it of order.items)
    for (let i = 0; i < it.quantity; i++)
      docs.push({ order: order._id, event: order.event, attendee: order.attendee, ticketType: it.ticketType, code: crypto.randomUUID() });
  await Ticket.insertMany(docs);
  const event = await Event.findById(order.event).select('title startDate venue');
  await sendMail({ to: user.email, subject: `Your tickets - ${event.title}`, html: emailHtml({
    title: 'Your tickets are confirmed', intro: `Thank you for your booking, ${user.name.split(' ')[0]}!`,
    rows: [['Event', event.title], ['Date', event.startDate.toDateString()], ['Tickets', String(docs.length)], ['Reference', payRef]],
    buttonText: 'View my tickets', buttonUrl: `${clientUrl()}/attendee/tickets`, footer: 'Show the QR code of each ticket at the entrance.' }) });
  await notify(user._id, { title: 'Tickets confirmed', body: `${docs.length} ticket(s) for "${event.title}"`, type: 'ticket', link: '/attendee/tickets' });
  return docs.length;
}

export const checkout = asyncHandler(async (req, res) => {
  const { eventId, items } = req.body;
  assertId(eventId, 'event id');
  if (!Array.isArray(items) || !items.length) throw new ApiError(400, 'Select at least one ticket');
  const event = await Event.findById(eventId);
  if (!event || event.status !== 'published') throw new ApiError(404, 'Event not found');
  if (event.endDate < new Date()) throw new ApiError(400, 'This event has ended');

  const lines = []; let total = 0; let count = 0;
  for (const it of items) {
    const qty = parseInt(it.quantity);
    const type = event.ticketTypes.find((t) => t.name === it.ticketType);
    if (!type) throw new ApiError(400, `Unknown ticket type "${it.ticketType}"`);
    if (!qty || qty < 1) throw new ApiError(400, 'Quantity must be at least 1');
    count += qty; total += type.price * qty;
    lines.push({ ticketType: type.name, quantity: qty, price: type.price });
  }
  if (count > MAX_PER_ORDER) throw new ApiError(400, `You can buy at most ${MAX_PER_ORDER} tickets per order`);

  // atomic seat reservation, rolled back if any line fails
  const done = [];
  for (const l of lines) {
    const r = await Event.updateOne(
      { _id: event._id, ticketTypes: { $elemMatch: { name: l.ticketType, remaining: { $gte: l.quantity } } } },
      { $inc: { 'ticketTypes.$.remaining': -l.quantity, 'ticketTypes.$.sold': l.quantity } });
    if (!r.modifiedCount) {
      await releaseInventory({ event: event._id, items: done });
      throw new ApiError(409, `Not enough "${l.ticketType}" tickets left`);
    }
    done.push(l);
  }
  const order = await TicketOrder.create({ event: event._id, attendee: req.user._id, items: lines, total, expiresAt: new Date(Date.now() + holdMinutes() * 60 * 1000) });
  let ticketCount = 0;
  if (total === 0) ticketCount = await confirmOrder(order, req.user, 'FREE');   // free tickets need no payment
  emitToEvent(event._id.toString(), 'tickets:updated', { eventId: event._id });
  res.status(201).json({ success: true, order, ticketCount, requiresPayment: total > 0,
    message: total > 0 ? `Order created. Complete the payment within ${holdMinutes()} minutes.` : 'Tickets confirmed.' });
});

export const payOrder = asyncHandler(async (req, res) => {
  const order = await TicketOrder.findOne({ _id: req.params.id, attendee: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found');
  if (order.status !== 'pending') throw new ApiError(400, `Order is ${order.status}`);
  if (paymentMode() === 'stripe') {                       // card payment on Stripe's page, confirmed in confirmOrderPayment
    const ev = await Event.findById(order.event).select('title');
    const s = await createCheckout({ amount: order.total, name: `Tickets: ${ev?.title || 'Event'}`, email: req.user.email, kind: 'order', id: order._id });
    return res.json({ success: true, redirectUrl: s.url });
  }
  const pay = await charge({ amount: order.total });
  const ticketCount = await confirmOrder(order, req.user, pay.ref);
  res.json({ success: true, order, ticketCount });
});

// the browser comes back from Stripe: verify with Stripe, then issue the tickets (safe to call twice)
export const confirmOrderPayment = asyncHandler(async (req, res) => {
  const order = await TicketOrder.findOne({ _id: req.params.id, attendee: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found');
  if (order.status === 'confirmed') return res.json({ success: true, order, already: true });
  if (order.status !== 'pending') throw new ApiError(409, `This order is ${order.status}. If you were charged, please contact support.`);
  const v = await verifyCheckout({ sessionId: req.body.sessionId, kind: 'order', id: order._id, amount: order.total });
  const ticketCount = await confirmOrder(order, req.user, v.ref);
  res.json({ success: true, order, ticketCount });
});

export const myOrders = asyncHandler(async (req, res) => {
  const items = await TicketOrder.find({ attendee: req.user._id }).populate('event', 'title slug startDate banner venue').sort({ createdAt: -1 });
  res.json({ success: true, items });
});

export const myTickets = asyncHandler(async (req, res) => {
  const tickets = await Ticket.find({ attendee: req.user._id, status: 'valid' }).populate('event', 'title slug startDate endDate venue banner').sort({ createdAt: -1 });
  const items = await Promise.all(tickets.map(async (t) => ({ ...t.toObject(), qr: await QRCode.toDataURL(t.code, { margin: 1, width: 280 }) })));
  res.json({ success: true, items });
});

export const cancelOrder = asyncHandler(async (req, res) => {
  const order = await TicketOrder.findOne({ _id: req.params.id, attendee: req.user._id }).populate('event', 'startDate');
  if (!order) throw new ApiError(404, 'Order not found');
  if (!['pending', 'confirmed'].includes(order.status)) throw new ApiError(400, `Order is already ${order.status}`);
  const was = order.status;
  if (was === 'confirmed') {
    if (order.event.startDate.getTime() - Date.now() < 48 * 3600 * 1000) throw new ApiError(400, 'Tickets can only be cancelled up to 48 hours before the event');
    if (await Ticket.exists({ order: order._id, checkedIn: true })) throw new ApiError(400, 'Tickets already used');
  }
  // Atomic claim: if the button is clicked twice, only the first request cancels and gives the seats back (once).
  const claimed = await TicketOrder.findOneAndUpdate({ _id: order._id, status: was },
    { $set: { status: 'cancelled', ...(was === 'confirmed' && order.total > 0 ? { paymentStatus: 'refunded' } : {}) } }, { new: true });
  if (!claimed) throw new ApiError(409, 'This order was just changed. Please refresh the page.');
  if (was === 'confirmed') await Ticket.updateMany({ order: order._id }, { $set: { status: 'cancelled' } });
  await releaseInventory({ event: order.event._id, items: order.items });
  res.json({ success: true, order: claimed, message: claimed.paymentStatus === 'refunded' ? 'Order cancelled. Refund will be processed.' : 'Order cancelled.' });
});

/* ---- organizer / admin ---- */
export const eventAttendees = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const items = await Ticket.find({ event: event._id, status: 'valid' }).populate('attendee', 'name email phone').sort({ createdAt: -1 });
  res.json({ success: true, items });
});

export const eventSales = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const items = await TicketOrder.find({ event: event._id, status: 'confirmed' }).populate('attendee', 'name email').sort({ createdAt: -1 });
  const revenue = items.reduce((s, o) => s + o.total, 0);
  res.json({ success: true, revenue, items });
});

export const checkIn = asyncHandler(async (req, res) => {
  const ticket = await Ticket.findOne({ code: String(req.body.code || '') }).populate('attendee', 'name email');
  if (!ticket || ticket.status !== 'valid') throw new ApiError(404, 'Invalid ticket');
  const event = await loadManagedEvent(ticket.event, req.user);
  if (ticket.checkedIn) throw new ApiError(409, `Already checked in at ${ticket.checkedInAt.toLocaleString()}`, 'ALREADY_CHECKED_IN');
  // Atomic: if two scanners read the same QR at the same moment, only one succeeds.
  const used = await Ticket.findOneAndUpdate({ _id: ticket._id, checkedIn: false, status: 'valid' }, { $set: { checkedIn: true, checkedInAt: new Date() } }, { new: true });
  if (!used) throw new ApiError(409, 'Already checked in', 'ALREADY_CHECKED_IN');
  await AnalyticsEvent.create({ event: event._id, type: 'checkIn', ref: ticket._id, user: ticket.attendee?._id });
  emitToEvent(event._id.toString(), 'checkin', { eventId: event._id });
  res.json({ success: true, message: 'Check-in successful', ticket: { type: ticket.ticketType, attendee: ticket.attendee } });
});
