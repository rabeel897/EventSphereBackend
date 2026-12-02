import { clientUrl } from '../utils/origins.js';
import Stall from '../models/Stall.js';
import Event from '../models/Event.js';
import StallBooking from '../models/StallBooking.js';
import User from '../models/User.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { loadManagedEvent } from '../utils/eventAccess.js';
import { assertId, pick } from '../utils/helpers.js';
import { emitToEvent } from '../sockets/index.js';
import { notify } from '../utils/notify.js';
import { charge, createCheckout, paymentMode, verifyCheckout } from '../utils/payments.js';
import { emailHtml } from '../utils/emailTemplate.js';
import { sendMail } from '../utils/mailer.js';
import { AnalyticsEvent } from '../models/Misc.js';

// give stalls back, but only those that still point at this booking (never free a stall someone else has since reserved)
const releaseStalls = (booking) => Stall.updateMany({ _id: { $in: booking.stalls }, booking: booking._id }, { $set: { status: 'available' }, $unset: { booking: '' } });

const stallPush = (eventId) => emitToEvent(eventId.toString(), 'stalls:updated', { eventId });

/* ---------------- floor plan (organizer / admin) ---------------- */
export const listStalls = asyncHandler(async (req, res) => {
  assertId(req.params.eventId, 'event id');
  const ev = await Event.findById(req.params.eventId).select('status organizer');
  const mayManage = req.user && ev && (req.user.role === 'admin' || ev.organizer.equals(req.user._id));
  if (!ev || (ev.status !== 'published' && !mayManage)) throw new ApiError(404, 'Event not found');      // drafts are private
  const stalls = await Stall.find({ event: req.params.eventId }).sort({ 'position.y': 1, 'position.x': 1 })
    .populate({ path: 'booking', select: 'participant boothDetails.boothName status', populate: { path: 'participant', select: 'name profile.companyName profile.logo' } });
  res.json({ success: true, items: stalls });
});

// body: { rows, cols, prefix, price, size, category, amenities }  -> auto grid
//   or  { stalls: [{ number, size, price, position }] }              -> custom list
export const createStalls = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  let docs = [];
  if (Array.isArray(req.body.stalls)) {
    docs = req.body.stalls.map((s) => ({ ...pick(s, ['number', 'size', 'price', 'category', 'amenities', 'position']), event: event._id }));
  } else {
    const { rows = 0, cols = 0, prefix = 'S', price, size, category, amenities } = req.body;
    if (!rows || !cols || price === undefined) throw new ApiError(400, 'Provide rows, cols and price (or a stalls array)');
    if (rows * cols > 500) throw new ApiError(400, 'Maximum 500 stalls at once');
    let n = (await Stall.countDocuments({ event: event._id })) + 1;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++)
      docs.push({ event: event._id, number: `${prefix}${n++}`, price, size, category, amenities, position: { x, y, w: 1, h: 1 } });
  }
  if (!docs.length) throw new ApiError(400, 'No stalls to create');
  const items = await Stall.insertMany(docs);   // duplicate (event, number) raises 409
  stallPush(event._id);
  res.status(201).json({ success: true, items });
});

export const updateStall = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const stall = await Stall.findOne({ _id: req.params.stallId, event: event._id });
  if (!stall) throw new ApiError(404, 'Stall not found');
  if (['reserved', 'booked'].includes(stall.status) && req.body.status && !['reserved', 'booked'].includes(req.body.status))
    throw new ApiError(400, 'This stall is linked to a booking. Reject or cancel the booking instead.');
  Object.assign(stall, pick(req.body, ['number', 'size', 'price', 'category', 'amenities', 'position']));
  if (['available', 'blocked'].includes(req.body.status) && stall.status !== 'reserved' && stall.status !== 'booked') stall.status = req.body.status;
  await stall.save();
  stallPush(event._id);
  res.json({ success: true, stall });
});

export const deleteStall = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const stall = await Stall.findOne({ _id: req.params.stallId, event: event._id });
  if (!stall) throw new ApiError(404, 'Stall not found');
  if (['reserved', 'booked'].includes(stall.status)) throw new ApiError(400, 'Cannot delete a reserved or booked stall');
  await stall.deleteOne();
  stallPush(event._id);
  res.json({ success: true });
});

/* ---------------- stall bookings ---------------- */
export const createBooking = asyncHandler(async (req, res) => {
  const { eventId, stallIds, boothDetails } = req.body;
  assertId(eventId, 'event id');
  if (!Array.isArray(stallIds) || !stallIds.length || stallIds.length > 10) throw new ApiError(400, 'Select between 1 and 10 stalls');
  stallIds.forEach((s) => assertId(s, 'stall id'));
  const event = await Event.findById(eventId);
  if (!event || event.status !== 'published') throw new ApiError(404, 'Event not found');
  if (event.endDate < new Date()) throw new ApiError(400, 'This event has already ended');

  // Atomic per stall: a stall is reserved only if it is STILL available, so two participants can never get the same stall.
  // If any stall fails, only the stalls reserved by THIS request are released again.
  const reserved = [];
  for (const id of [...new Set(stallIds)]) {
    const ok = await Stall.findOneAndUpdate({ _id: id, event: eventId, status: 'available' }, { $set: { status: 'reserved' } });
    if (!ok) {
      if (reserved.length) await Stall.updateMany({ _id: { $in: reserved } }, { $set: { status: 'available' } });
      throw new ApiError(409, 'One or more selected stalls are no longer available. Please choose again.');
    }
    reserved.push(ok._id);
  }
  const stalls = await Stall.find({ _id: { $in: reserved } });
  const amount = stalls.reduce((sum, s) => sum + s.price, 0);
  const booking = await StallBooking.create({ event: eventId, participant: req.user._id, stalls: reserved, amount, boothDetails });
  await Stall.updateMany({ _id: { $in: reserved } }, { $set: { booking: booking._id } });

  stallPush(eventId);
  await notify(event.organizer, { title: 'New stall application', body: `${req.user.profile?.companyName || req.user.name} applied for ${stalls.map((s) => s.number).join(', ')} in "${event.title}"`, type: 'stall', link: '/organizer/applications' });
  res.status(201).json({ success: true, booking });
});

export const myBookings = asyncHandler(async (req, res) => {
  const items = await StallBooking.find({ participant: req.user._id })
    .populate('event', 'title slug startDate endDate banner venue').populate('stalls', 'number size price').sort({ createdAt: -1 });
  res.json({ success: true, items });
});

export const eventBookings = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const filter = { event: event._id }; if (req.query.status) filter.status = req.query.status;
  const items = await StallBooking.find(filter).populate('stalls', 'number size price')
    .populate('participant', 'name email phone profile').sort({ createdAt: -1 });
  res.json({ success: true, items });
});

export const decideBooking = asyncHandler(async (req, res) => {
  const { decision, reason } = req.body;
  if (!['approve', 'reject'].includes(decision)) throw new ApiError(400, 'decision must be approve or reject');
  const booking = await StallBooking.findById(req.params.id);
  if (!booking) throw new ApiError(404, 'Booking not found');
  const event = await loadManagedEvent(booking.event, req.user);
  if (booking.status !== 'pending') throw new ApiError(400, `Booking is already ${booking.status}`);
  if (decision === 'reject' && !reason) throw new ApiError(400, 'Please give a reason for rejection');

  // Atomic claim: two organizers (or two clicks) cannot decide the same application twice.
  const claimed = await StallBooking.findOneAndUpdate({ _id: booking._id, status: 'pending' },
    { $set: { status: decision === 'approve' ? 'approved' : 'rejected', decidedAt: new Date(), ...(decision === 'reject' ? { rejectReason: reason } : {}) } }, { new: true });
  if (!claimed) throw new ApiError(409, 'This application was just handled. Please refresh.');
  if (decision === 'reject') await releaseStalls(claimed);
  stallPush(event._id);
  await notify(booking.participant, {
    title: decision === 'approve' ? 'Stall application approved' : 'Stall application rejected',
    body: decision === 'approve' ? `Your application for "${event.title}" was approved. Please complete the payment.` : `Reason: ${reason}`,
    type: 'stall', link: '/participant/bookings' });
  res.json({ success: true, booking: claimed });
});

export const payBooking = asyncHandler(async (req, res) => {
  const booking = await StallBooking.findOne({ _id: req.params.id, participant: req.user._id }).populate('event', 'title organizer').populate('stalls', 'number');
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (booking.status !== 'approved') throw new ApiError(400, 'Only approved bookings can be paid');
  if (paymentMode() === 'stripe') {                       // card payment on Stripe's page, confirmed in confirmBookingPayment
    const s = await createCheckout({ amount: booking.amount, name: `Stalls: ${booking.event.title}`, email: req.user.email, kind: 'booking', id: booking._id });
    return res.json({ success: true, redirectUrl: s.url });
  }
  const pay = await charge({ amount: booking.amount });
  await finishBookingPayment(booking, req.user, pay.ref);
  res.json({ success: true, booking });
});

async function finishBookingPayment(booking, user, ref) {
  // Atomic claim: a double click or a reloaded payment-return page must not pay (and email) twice.
  const claimed = await StallBooking.findOneAndUpdate({ _id: booking._id, status: 'approved' }, { $set: { status: 'paid', paymentRef: ref, paidAt: new Date() } }, { new: true });
  if (!claimed) return false;
  booking.status = 'paid'; booking.paymentRef = ref;
  await Stall.updateMany({ _id: { $in: booking.stalls.map((s) => s._id) } }, { $set: { status: 'booked' } });
  stallPush(booking.event._id);
  await sendMail({ to: user.email, subject: `Stall booking confirmed - ${booking.event.title}`, html: emailHtml({
    title: 'Your stall booking is confirmed', intro: `Hello ${user.name.split(' ')[0]}, your payment was received.`,
    rows: [['Event', booking.event.title], ['Stalls', booking.stalls.map((s) => s.number).join(', ')], ['Amount', String(booking.amount)], ['Reference', ref]],
    buttonText: 'Manage my booth', buttonUrl: `${clientUrl()}/participant/booth` }) });
  await notify(booking.event.organizer, { title: 'Stall payment received', body: `Booking ${ref} paid`, type: 'stall', link: '/organizer/applications' });
  return true;
}

// the browser comes back from Stripe: verify with Stripe, then confirm the stalls (safe to call twice)
export const confirmBookingPayment = asyncHandler(async (req, res) => {
  const booking = await StallBooking.findOne({ _id: req.params.id, participant: req.user._id }).populate('event', 'title organizer').populate('stalls', 'number');
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (booking.status === 'paid') return res.json({ success: true, booking, already: true });
  if (booking.status !== 'approved') throw new ApiError(409, `This booking is ${booking.status}. If you were charged, please contact support.`);
  const v = await verifyCheckout({ sessionId: req.body.sessionId, kind: 'booking', id: booking._id, amount: booking.amount });
  await finishBookingPayment(booking, req.user, v.ref);
  res.json({ success: true, booking });
});

export const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await StallBooking.findOne({ _id: req.params.id, participant: req.user._id });
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (!['pending', 'approved'].includes(booking.status)) throw new ApiError(400, booking.status === 'paid' ? 'Paid bookings must be cancelled through the organizer' : `Booking is already ${booking.status}`);
  const claimed = await StallBooking.findOneAndUpdate({ _id: booking._id, participant: req.user._id, status: { $in: ['pending', 'approved'] } }, { $set: { status: 'cancelled' } }, { new: true });
  if (!claimed) throw new ApiError(409, 'This booking was just changed. Please refresh.');
  await releaseStalls(claimed);
  stallPush(booking.event);
  res.json({ success: true, booking: claimed });
});

// organizer/admin can cancel a paid booking too (refund handled outside the system in simulated mode)
export const forceCancelBooking = asyncHandler(async (req, res) => {
  const booking = await StallBooking.findById(req.params.id);
  if (!booking) throw new ApiError(404, 'Booking not found');
  await loadManagedEvent(booking.event, req.user);
  if (booking.status === 'cancelled') throw new ApiError(400, 'Already cancelled');
  const claimed = await StallBooking.findOneAndUpdate({ _id: booking._id, status: { $ne: 'cancelled' } }, { $set: { status: 'cancelled' } }, { new: true });
  if (!claimed) throw new ApiError(409, 'Already cancelled');
  await releaseStalls(claimed);
  stallPush(booking.event);
  await notify(booking.participant, { title: 'Stall booking cancelled', body: 'The organizer cancelled your booking.', type: 'stall', link: '/participant/bookings' });
  res.json({ success: true, booking: claimed });
});

export const updateBooth = asyncHandler(async (req, res) => {
  const booking = await StallBooking.findOne({ _id: req.params.id, participant: req.user._id });
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (['rejected', 'cancelled'].includes(booking.status)) throw new ApiError(400, 'This booking is closed');
  booking.boothDetails = { ...booking.boothDetails?.toObject?.(), ...pick(req.body, ['boothName', 'products', 'description', 'staff', 'needs', 'brochure', 'gallery']) };
  await booking.save();
  res.json({ success: true, booking });
});

// public: a visitor opened an exhibitor/booth page (feeds booth-traffic analytics)
export const trackBoothVisit = asyncHandler(async (req, res) => {
  assertId(req.params.stallId, 'stall id');
  const stall = await Stall.findById(req.params.stallId).select('event');
  if (stall) await AnalyticsEvent.create({ event: stall.event, type: 'boothVisit', ref: stall._id, user: req.user?._id });
  res.json({ success: true });
});

// public exhibitors directory (participants who have a paid/approved booking), optionally per event
export const listExhibitors = asyncHandler(async (req, res) => {
  const { q, category, eventId } = req.query;
  let userIds;
  if (eventId) { assertId(eventId, 'event id'); userIds = await StallBooking.distinct('participant', { event: eventId, status: { $in: ['approved', 'paid'] } }); }
  const filter = { role: 'participant', status: 'active' };
  if (userIds) filter._id = { $in: userIds };
  if (category) filter['profile.category'] = category;
  if (q) { const r = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); filter.$or = [{ 'profile.companyName': r }, { 'profile.products': r }, { 'profile.description': r }, { name: r }]; }
  // public list: do NOT expose documents (verification files) or private contact details
  const items = await User.find(filter).select('name city country profile.companyName profile.category profile.logo profile.banner profile.description profile.products profile.website profile.socialLinks').limit(100);
  res.json({ success: true, items });
});
