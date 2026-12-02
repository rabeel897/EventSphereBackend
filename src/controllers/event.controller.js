import Event from '../models/Event.js';
import Stall from '../models/Stall.js';
import Session from '../models/Session.js';
import StallBooking from '../models/StallBooking.js';
import { TicketOrder, Ticket } from '../models/Ticket.js';
import { AnalyticsEvent } from '../models/Misc.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { uniqueSlug } from '../utils/slug.js';
import { pageParams, pageResult, escapeRegex, pick } from '../utils/helpers.js';
import { loadManagedEvent } from '../utils/eventAccess.js';
import { emitToEvent } from '../sockets/index.js';

const FIELDS = ['title', 'theme', 'category', 'description', 'startDate', 'endDate', 'venue', 'banner',
  'gallery', 'promoVideo', 'floorPlanImage'];

// keep "sold" when organizer edits ticket types, and recompute "remaining"
function mergeTicketTypes(existing, incoming) {
  return incoming.map((t) => {
    const old = existing.find((e) => e.name === t.name);
    const sold = old ? old.sold : 0;
    if (t.quantity < sold) throw new ApiError(400, `Quantity for "${t.name}" cannot be less than tickets already sold (${sold})`);
    return { name: t.name, price: t.price, quantity: t.quantity, description: t.description, sold, remaining: t.quantity - sold };
  });
}

export const listEvents = asyncHandler(async (req, res) => {
  const { q, category, city, from, to, price, status, sort, organizer, featured } = req.query;
  const filter = { status: 'published' };
  if (q) filter.$or = [{ title: new RegExp(escapeRegex(q), 'i') }, { theme: new RegExp(escapeRegex(q), 'i') }, { 'venue.city': new RegExp(escapeRegex(q), 'i') }];
  if (category) filter.category = category;
  if (city) filter['venue.city'] = new RegExp(`^${escapeRegex(city)}$`, 'i');
  if (organizer) filter.organizer = organizer;
  if (featured === 'true') filter.featured = true;
  if (from || to) filter.startDate = { ...(from && { $gte: new Date(from) }), ...(to && { $lte: new Date(to) }) };
  if (price === 'free') filter['ticketTypes.price'] = 0;
  if (price === 'paid') filter['ticketTypes.price'] = { $gt: 0 };
  const now = new Date();
  if (status === 'upcoming') filter.startDate = { ...(filter.startDate || {}), $gt: now };
  if (status === 'ongoing') { filter.startDate = { $lte: now }; filter.endDate = { $gte: now }; }
  if (status === 'past') filter.endDate = { $lt: now };

  const sorts = { newest: { createdAt: -1 }, oldest: { createdAt: 1 }, date: { startDate: 1 }, popular: { views: -1 } };
  const pg = pageParams(req.query);
  const [items, total] = await Promise.all([
    Event.find(filter).populate('category', 'name slug').populate('organizer', 'name profile.organizationName profile.logo')
      .sort(sorts[sort] || { startDate: 1 }).skip(pg.skip).limit(pg.limit),
    Event.countDocuments(filter),
  ]);
  res.json({ success: true, ...pageResult(items, total, pg) });
});

export const getEvent = asyncHandler(async (req, res) => {
  const event = await Event.findOne({ slug: req.params.slug })
    .populate('category', 'name slug').populate('organizer', 'name profile.organizationName profile.logo profile.website');
  const isOwnerOrAdmin = req.user && (req.user.role === 'admin' || event?.organizer?._id?.toString() === req.user._id.toString());
  if (!event || (event.status === 'draft' && !isOwnerOrAdmin)) throw new ApiError(404, 'Event not found');
  if (!isOwnerOrAdmin) { Event.updateOne({ _id: event._id }, { $inc: { views: 1 } }).exec(); AnalyticsEvent.create({ event: event._id, type: 'view', user: req.user?._id }).catch(() => {}); }
  const [stallStats, sessions] = await Promise.all([
    Stall.aggregate([{ $match: { event: event._id } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Session.countDocuments({ event: event._id, cancelled: false }),
  ]);
  res.json({ success: true, event, stalls: Object.fromEntries(stallStats.map((s) => [s._id, s.count])), sessionCount: sessions });
});

export const myEvents = asyncHandler(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { organizer: req.user._id };
  if (req.query.status) filter.status = req.query.status;
  let q = Event.find(filter).populate('category', 'name').sort({ createdAt: -1 });
  if (req.user.role === 'admin') q = q.populate('organizer', 'name email profile.organizationName');   // admin list shows who owns each event
  res.json({ success: true, items: await q });
});

export const createEvent = asyncHandler(async (req, res) => {
  const data = pick(req.body, FIELDS);
  const slug = await uniqueSlug(Event, data.title || 'event');
  const ticketTypes = mergeTicketTypes([], req.body.ticketTypes || []);
  const event = await Event.create({ ...data, ticketTypes, slug, organizer: req.user._id,
    status: req.body.status === 'published' ? 'published' : 'draft' });
  res.status(201).json({ success: true, event });
});

export const updateEvent = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.id, req.user);
  Object.assign(event, pick(req.body, FIELDS));
  if (req.body.ticketTypes) event.ticketTypes = mergeTicketTypes(event.ticketTypes, req.body.ticketTypes);
  if (req.body.status && ['draft', 'published', 'cancelled', 'completed'].includes(req.body.status)) event.status = req.body.status;
  if (req.user.role === 'admin' && req.body.featured !== undefined) event.featured = !!req.body.featured;
  await event.save();
  emitToEvent(event._id.toString(), 'event:updated', { eventId: event._id });
  res.json({ success: true, event });
});

export const setStatus = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.id, req.user);
  const { status, featured } = req.body;
  if (status) {
    if (!['draft', 'published', 'cancelled', 'completed'].includes(status)) throw new ApiError(400, 'Invalid status');
    event.status = status;
  }
  if (featured !== undefined) {
    if (req.user.role !== 'admin') throw new ApiError(403, 'Only admin can feature events');
    event.featured = !!featured;
  }
  await event.save();
  emitToEvent(event._id.toString(), 'event:updated', { eventId: event._id });
  res.json({ success: true, event });
});

export const deleteEvent = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.id, req.user);
  if (req.user.role !== 'admin') {
    const [paidStalls, paidOrders] = await Promise.all([
      StallBooking.exists({ event: event._id, status: 'paid' }),
      TicketOrder.exists({ event: event._id, status: 'confirmed' }),
    ]);
    if (paidStalls || paidOrders)
      throw new ApiError(400, 'This event has paid bookings. Cancel it instead, or ask the admin to delete it.');
  }
  await Promise.all([
    Stall.deleteMany({ event: event._id }), Session.deleteMany({ event: event._id }),
    StallBooking.deleteMany({ event: event._id }), Ticket.deleteMany({ event: event._id }),
    TicketOrder.deleteMany({ event: event._id }), AnalyticsEvent.deleteMany({ event: event._id }),
  ]);
  await event.deleteOne();
  res.json({ success: true, message: 'Event deleted' });
});
