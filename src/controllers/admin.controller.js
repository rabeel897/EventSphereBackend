import { clientUrl } from '../utils/origins.js';
import User from '../models/User.js';
import Event from '../models/Event.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { pageParams, pageResult, escapeRegex, assertId } from '../utils/helpers.js';
import { notify } from '../utils/notify.js';
import { sendMail } from '../utils/mailer.js';
import { emailHtml } from '../utils/emailTemplate.js';

export const listUsers = asyncHandler(async (req, res) => {
  const { role, status, q } = req.query;
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (q) { const r = new RegExp(escapeRegex(q), 'i'); filter.$or = [{ name: r }, { email: r }, { 'profile.companyName': r }, { 'profile.organizationName': r }]; }
  const pg = pageParams(req.query, 20);
  const [items, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit), User.countDocuments(filter)]);
  res.json({ success: true, ...pageResult(items, total, pg) });
});

export const getUser = asyncHandler(async (req, res) => {
  assertId(req.params.id, 'user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');
  res.json({ success: true, user });
});

export const approveOrganizer = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user || user.role !== 'organizer') throw new ApiError(404, 'Organizer not found');
  const approve = req.body.approve !== false;
  if (!approve && !req.body.reason) throw new ApiError(400, 'Please give a reason');
  user.status = approve ? 'active' : 'rejected'; user.rejectReason = approve ? undefined : req.body.reason;
  await user.save();
  await notify(user._id, { title: approve ? 'Your organizer account is approved' : 'Organizer registration rejected', body: approve ? 'You can now create events.' : req.body.reason, type: 'approval', link: '/organizer/dashboard' });
  await sendMail({ to: user.email, subject: approve ? 'EventSphere: organizer account approved' : 'EventSphere: registration update',
    html: approve
      ? emailHtml({ title: 'Your organizer account is approved', intro: 'Great news! You can now log in and create your first event.', buttonText: 'Open organizer panel', buttonUrl: `${clientUrl()}/organizer/dashboard` })
      : emailHtml({ title: 'Registration update', intro: 'Unfortunately your organizer registration was not approved.', rows: [['Reason', req.body.reason]], footer: 'You can contact us if you think this is a mistake.' }) });
  res.json({ success: true, user });
});

export const updateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');
  if (user._id.equals(req.user._id) && (req.body.status || req.body.role)) throw new ApiError(400, 'You cannot change your own role or status');
  if (req.body.status) { if (!['active', 'pending', 'blocked', 'rejected'].includes(req.body.status)) throw new ApiError(400, 'Invalid status'); user.status = req.body.status; }
  if (req.body.role) { if (!['attendee', 'participant', 'organizer', 'admin'].includes(req.body.role)) throw new ApiError(400, 'Invalid role'); user.role = req.body.role; }
  await user.save();
  res.json({ success: true, user });
});

export const deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');
  if (user._id.equals(req.user._id)) throw new ApiError(400, 'You cannot delete yourself');
  if (user.role === 'organizer' && (await Event.exists({ organizer: user._id }))) throw new ApiError(400, 'This organizer still has events. Delete or reassign them first.');
  await user.deleteOne();
  res.json({ success: true });
});

export const createAdminUser = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 8) throw new ApiError(400, 'name, email and a password (8+ chars) are required');
  if (await User.exists({ email: email.toLowerCase() })) throw new ApiError(409, 'Email already exists');
  const user = await User.create({ name, email, password, role: 'admin', status: 'active', emailVerified: true });
  res.status(201).json({ success: true, user });
});

// move an event to another organizer
export const reassignEvent = asyncHandler(async (req, res) => {
  const organizer = await User.findOne({ _id: req.body.organizerId, role: 'organizer', status: 'active' });
  if (!organizer) throw new ApiError(404, 'Active organizer not found');
  const event = await Event.findByIdAndUpdate(req.params.id, { organizer: organizer._id }, { new: true });
  if (!event) throw new ApiError(404, 'Event not found');
  res.json({ success: true, event });
});
