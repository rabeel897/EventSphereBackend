import slugify from 'slugify';
import Category from '../models/Category.js';
import Event from '../models/Event.js';
import { Notification, Feedback, ContactMessage } from '../models/Misc.js';
import User from '../models/User.js';
import StallBooking from '../models/StallBooking.js';
import { Ticket } from '../models/Ticket.js';
import { loadManagedEvent } from '../utils/eventAccess.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { notify } from '../utils/notify.js';
import { sendMail } from '../utils/mailer.js';
import { emailHtml } from '../utils/emailTemplate.js';
import { pageParams, pageResult, pick, assertId } from '../utils/helpers.js';

/* categories */
export const listCategories = asyncHandler(async (req, res) => {
  const filter = req.query.type ? { type: req.query.type } : {};
  res.json({ success: true, items: await Category.find(filter).sort({ name: 1 }) });
});
export const createCategory = asyncHandler(async (req, res) => {
  const { name, type, icon } = req.body;
  if (!name || !['event', 'blog', 'exhibitor'].includes(type)) throw new ApiError(400, 'name and a valid type are required');
  const category = await Category.create({ name, type, icon, slug: slugify(name, { lower: true, strict: true }) });
  res.status(201).json({ success: true, category });
});
export const updateCategory = asyncHandler(async (req, res) => {
  const c = await Category.findById(req.params.id);
  if (!c) throw new ApiError(404, 'Category not found');
  if (req.body.name) { c.name = req.body.name; c.slug = slugify(req.body.name, { lower: true, strict: true }); }
  if (req.body.icon !== undefined) c.icon = req.body.icon;
  await c.save();
  res.json({ success: true, category: c });
});
export const deleteCategory = asyncHandler(async (req, res) => {
  if (await Event.exists({ category: req.params.id })) throw new ApiError(400, 'Category is used by events');
  await Category.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

/* public numbers for the website home/about page */
export const publicStats = asyncHandler(async (req, res) => {
  const [events, exhibitors, attendees, organizers] = await Promise.all([
    Event.countDocuments({ status: 'published' }),
    User.countDocuments({ role: 'participant', status: 'active' }),
    User.countDocuments({ role: 'attendee', status: 'active' }),
    User.countDocuments({ role: 'organizer', status: 'active' }),
  ]);
  res.json({ success: true, events, exhibitors, attendees, organizers });
});

/* notifications */
export const myNotifications = asyncHandler(async (req, res) => {
  const pg = pageParams(req.query, 20);
  const [items, total, unread] = await Promise.all([
    Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit),
    Notification.countDocuments({ user: req.user._id }),
    Notification.countDocuments({ user: req.user._id, read: false }),
  ]);
  res.json({ success: true, unread, ...pageResult(items, total, pg) });
});
export const markRead = asyncHandler(async (req, res) => {
  assertId(req.params.id, 'id');
  await Notification.updateOne({ _id: req.params.id, user: req.user._id }, { read: true });
  res.json({ success: true });
});
export const markAllRead = asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ success: true });
});
// admin / organizer announcement
export const broadcast = asyncHandler(async (req, res) => {
  const { title, body, roles, eventId } = req.body;
  if (!title) throw new ApiError(400, 'title is required');
  let ids;
  if (eventId) {
    const event = await loadManagedEvent(eventId, req.user);
    const [a, p] = await Promise.all([Ticket.distinct('attendee', { event: event._id }), StallBooking.distinct('participant', { event: event._id, status: { $in: ['approved', 'paid'] } })]);
    ids = [...a, ...p];
  } else {
    if (req.user.role !== 'admin') throw new ApiError(403, 'Organizers can only announce to their own event');
    const filter = { status: 'active' }; if (Array.isArray(roles) && roles.length) filter.role = { $in: roles };
    ids = await User.find(filter).distinct('_id');
  }
  await Promise.all(ids.map((id) => notify(id, { title, body, type: 'announcement' })));
  res.json({ success: true, sent: ids.length });
});

/* feedback */
export const createFeedback = asyncHandler(async (req, res) => {
  const data = pick(req.body, ['event', 'type', 'rating', 'message']);
  const fb = await Feedback.create({ ...data, user: req.user._id });
  const admins = await User.find({ role: 'admin' }).select('_id');
  await Promise.all(admins.map((a) => notify(a._id, { title: 'New feedback', body: data.message.slice(0, 80), type: 'feedback', link: '/admin/feedback' })));
  res.status(201).json({ success: true, feedback: fb });
});
export const listFeedback = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.user.role === 'organizer') filter.event = { $in: await Event.find({ organizer: req.user._id }).distinct('_id') };
  const items = await Feedback.find(filter).populate('user', 'name email role').populate('event', 'title').sort({ createdAt: -1 }).limit(200);
  res.json({ success: true, items });
});
export const updateFeedback = asyncHandler(async (req, res) => {
  const fb = await Feedback.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true, runValidators: true });
  if (!fb) throw new ApiError(404, 'Feedback not found');
  res.json({ success: true, feedback: fb });
});
export const myFeedback = asyncHandler(async (req, res) => {
  res.json({ success: true, items: await Feedback.find({ user: req.user._id }).populate('event', 'title').sort({ createdAt: -1 }) });
});

/* contact form (public) */
export const createContact = asyncHandler(async (req, res) => {
  const { name, email, subject, message } = req.body;
  if (!name || !email || !message) throw new ApiError(400, 'name, email and message are required');
  await ContactMessage.create({ name, email, subject, message });
  const admins = await User.find({ role: 'admin' }).select('_id');
  await Promise.all(admins.map((a) => notify(a._id, { title: 'New contact message', body: `${name}: ${subject || message.slice(0, 50)}`, type: 'contact', link: '/admin/contact' })));
  res.status(201).json({ success: true, message: 'Thank you! We will get back to you soon.' });
});
export const listContacts = asyncHandler(async (req, res) => {
  const filter = req.query.status ? { status: req.query.status } : {};
  res.json({ success: true, items: await ContactMessage.find(filter).sort({ createdAt: -1 }).limit(200) });
});
export const replyContact = asyncHandler(async (req, res) => {
  const c = await ContactMessage.findById(req.params.id);
  if (!c) throw new ApiError(404, 'Message not found');
  if (req.body.reply) { c.reply = req.body.reply; c.status = 'resolved'; await sendMail({ to: c.email, subject: `Re: ${c.subject || 'Your message'}`, html: emailHtml({ title: 'Reply from EventSphere', intro: req.body.reply, footer: `In reply to your message: ${c.subject || ''}` }) }); }
  if (req.body.status) c.status = req.body.status;
  await c.save();
  res.json({ success: true, contact: c });
});
