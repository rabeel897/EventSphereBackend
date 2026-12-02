import mongoose from 'mongoose';
import Event from '../models/Event.js';
import User from '../models/User.js';
import Session from '../models/Session.js';
import Stall from '../models/Stall.js';
import StallBooking from '../models/StallBooking.js';
import Blog from '../models/Blog.js';
import { TicketOrder, Ticket } from '../models/Ticket.js';
import { AnalyticsEvent, Feedback, ContactMessage } from '../models/Misc.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { assertId } from '../utils/helpers.js';
import { loadManagedEvent } from '../utils/eventAccess.js';

const oid = (v) => new mongoose.Types.ObjectId(v);

// stats for a list of event ids (organizer: own events, admin: all or one)
async function buildStats(eventIds) {
  const match = { event: { $in: eventIds } };
  const [events, orders, bookings, engagement, booth, sessions, checkins, daily] = await Promise.all([
    Event.countDocuments({ _id: { $in: eventIds } }),
    TicketOrder.aggregate([{ $match: { ...match, status: 'confirmed' } }, { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }]),
    StallBooking.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    AnalyticsEvent.aggregate([{ $match: match }, { $group: { _id: '$type', count: { $sum: 1 } } }]),
    AnalyticsEvent.aggregate([{ $match: { ...match, type: 'boothVisit' } }, { $group: { _id: '$ref', visits: { $sum: 1 } } }, { $sort: { visits: -1 } }, { $limit: 10 },
      { $lookup: { from: 'stalls', localField: '_id', foreignField: '_id', as: 'stall' } }, { $unwind: '$stall' }, { $project: { visits: 1, number: '$stall.number' } }]),
    Session.aggregate([{ $match: { event: { $in: eventIds } } }, { $project: { title: 1, registered: { $size: '$registered' }, bookmarks: { $size: '$bookmarkedBy' } } }, { $sort: { registered: -1 } }, { $limit: 10 }]),
    Ticket.countDocuments({ ...match, checkedIn: true }),
    AnalyticsEvent.aggregate([{ $match: { ...match, createdAt: { $gte: new Date(Date.now() - 14 * 864e5) } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
  ]);
  const ticketsSold = await Ticket.countDocuments({ ...match, status: 'valid' });
  return {
    events, ticketsSold, checkedIn: checkins,
    revenue: { tickets: orders[0]?.revenue || 0, stalls: bookings.filter((b) => b._id === 'paid').reduce((s, b) => s + b.amount, 0) },
    stallBookings: Object.fromEntries(bookings.map((b) => [b._id, b.count])),
    engagement: Object.fromEntries(engagement.map((e) => [e._id, e.count])),
    boothTraffic: booth, sessionPopularity: sessions, activityLast14Days: daily,
  };
}

export const organizerStats = asyncHandler(async (req, res) => {
  const ids = await Event.find({ organizer: req.user._id }).distinct('_id');
  const pendingApplications = await StallBooking.countDocuments({ event: { $in: ids }, status: 'pending' });
  res.json({ success: true, ...(await buildStats(ids)), pendingApplications });
});

export const eventStats = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const stalls = await Stall.aggregate([{ $match: { event: event._id } }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
  res.json({ success: true, ...(await buildStats([event._id])), stalls: Object.fromEntries(stalls.map((s) => [s._id, s.count])) });
});

export const adminStats = asyncHandler(async (req, res) => {
  const ids = await Event.find().distinct('_id');
  const [users, eventsByStatus, pendingOrganizers, blogsPending, newContacts, newFeedback, stats] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    Event.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    User.countDocuments({ role: 'organizer', status: 'pending' }),
    Blog.countDocuments({ status: 'pending' }),
    ContactMessage.countDocuments({ status: 'new' }),
    Feedback.countDocuments({ status: 'new' }),
    buildStats(ids),
  ]);
  res.json({ success: true, ...stats, users: Object.fromEntries(users.map((u) => [u._id, u.count])),
    eventsByStatus: Object.fromEntries(eventsByStatus.map((e) => [e._id, e.count])), pendingOrganizers, blogsPending, newContacts, newFeedback });
});

// public tracking (page opened, exhibitor viewed...) - only whitelisted types
export const track = asyncHandler(async (req, res) => {
  const { eventId, type, ref } = req.body;
  if (!['view', 'exhibitorView'].includes(type)) return res.json({ success: true });
  assertId(eventId, 'event id');
  await AnalyticsEvent.create({ event: oid(eventId), type, ref: ref && oid(ref), user: req.user?._id });
  res.json({ success: true });
});
