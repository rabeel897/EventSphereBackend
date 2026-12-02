import Session from '../models/Session.js';
import Event from '../models/Event.js';
import { AnalyticsEvent } from '../models/Misc.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { assertId, pick } from '../utils/helpers.js';
import { loadManagedEvent } from '../utils/eventAccess.js';
import { emitToEvent } from '../sockets/index.js';
import { notify } from '../utils/notify.js';

const FIELDS = ['title', 'description', 'speakers', 'location', 'startTime', 'endTime', 'capacity'];

async function assertNoClash(eventId, body, ignoreId) {
  const start = new Date(body.startTime), end = new Date(body.endTime);
  if (!(start < end)) throw new ApiError(400, 'End time must be after start time');
  const clash = await Session.findOne({ event: eventId, location: body.location, cancelled: false,
    _id: { $ne: ignoreId }, startTime: { $lt: end }, endTime: { $gt: start } });
  if (clash) throw new ApiError(409, `Time clash: "${clash.title}" is already scheduled in ${body.location} at that time`);
}

const push = (session, type) => emitToEvent(session.event.toString(), 'schedule:updated', { type, sessionId: session._id });

export const listSessions = asyncHandler(async (req, res) => {
  assertId(req.params.eventId, 'event id');
  const ev = await Event.findById(req.params.eventId).select('status organizer');
  const mayManage = req.user && ev && (req.user.role === 'admin' || ev.organizer.equals(req.user._id));
  if (!ev || (ev.status !== 'published' && !mayManage)) throw new ApiError(404, 'Event not found');      // drafts are private
  const items = await Session.find({ event: req.params.eventId }).sort({ startTime: 1 }).lean();
  const uid = req.user?._id?.toString();
  res.json({ success: true, items: items.map((s) => ({
    ...s, registeredCount: s.registered.length,
    registered: undefined, bookmarkedBy: undefined,
    isRegistered: !!uid && s.registered.some((r) => r.toString() === uid),
    isBookmarked: !!uid && s.bookmarkedBy.some((r) => r.toString() === uid),
  })) });
});

export const createSession = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  await assertNoClash(event._id, req.body);
  const session = await Session.create({ ...pick(req.body, FIELDS), event: event._id });
  push(session, 'created');
  res.status(201).json({ success: true, session });
});

export const updateSession = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const session = await Session.findOne({ _id: req.params.sessionId, event: event._id });
  if (!session) throw new ApiError(404, 'Session not found');
  const next = { location: session.location, startTime: session.startTime, endTime: session.endTime, ...pick(req.body, ['location', 'startTime', 'endTime']) };
  await assertNoClash(event._id, next, session._id);
  Object.assign(session, pick(req.body, FIELDS));
  if (req.body.cancelled !== undefined) session.cancelled = !!req.body.cancelled;
  session.reminderSent = false;
  await session.save();
  push(session, 'updated');
  const people = new Set([...session.registered, ...session.bookmarkedBy].map(String));
  await Promise.all([...people].map((id) => notify(id, { title: session.cancelled ? 'Session cancelled' : 'Session updated', body: session.title, type: 'schedule', link: `/events/${event.slug}` })));
  res.json({ success: true, session });
});

export const deleteSession = asyncHandler(async (req, res) => {
  const event = await loadManagedEvent(req.params.eventId, req.user);
  const session = await Session.findOneAndDelete({ _id: req.params.sessionId, event: event._id });
  if (!session) throw new ApiError(404, 'Session not found');
  push(session, 'deleted');
  res.json({ success: true });
});

const toggle = (field) => asyncHandler(async (req, res) => {
  assertId(req.params.sessionId, 'session id');
  const session = await Session.findById(req.params.sessionId);
  if (!session || session.cancelled) throw new ApiError(404, 'Session not found');
  const has = session[field].some((u) => u.toString() === req.user._id.toString());
  if (has) session[field].pull(req.user._id);
  else {
    if (field === 'registered' && session.capacity && session.registered.length >= session.capacity) throw new ApiError(409, 'This session is full');
    session[field].push(req.user._id);
    if (field === 'registered') await AnalyticsEvent.create({ event: session.event, type: 'sessionJoin', ref: session._id, user: req.user._id });
  }
  await session.save();
  res.json({ success: true, active: !has, registeredCount: session.registered.length });
});
export const toggleRegister = toggle('registered');
export const toggleBookmark = toggle('bookmarkedBy');

export const mySessions = asyncHandler(async (req, res) => {
  const items = await Session.find({ $or: [{ registered: req.user._id }, { bookmarkedBy: req.user._id }] })
    .populate('event', 'title slug').sort({ startTime: 1 }).lean();
  const uid = req.user._id.toString();
  res.json({ success: true, items: items.map((s) => ({ ...s, registered: undefined, bookmarkedBy: undefined,
    isRegistered: s.registered.some((r) => r.toString() === uid), isBookmarked: s.bookmarkedBy.some((r) => r.toString() === uid) })) });
});
