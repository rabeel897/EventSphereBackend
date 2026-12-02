import { clientUrl } from '../utils/origins.js';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Event from '../models/Event.js';
import StallBooking from '../models/StallBooking.js';
import { Ticket } from '../models/Ticket.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { signToken, randomToken, hashToken } from '../utils/token.js';
import { sendMail } from '../utils/mailer.js';
import { emailHtml } from '../utils/emailTemplate.js';
import { pick, cleanUrl } from '../utils/helpers.js';
import { notify } from '../utils/notify.js';

const HOUR = 60 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const LOCK_MS = 15 * 60 * 1000;
// compared against when the email does not exist, so response time does not reveal which emails are registered
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

async function sendVerification(user) {
  const { raw, hash } = randomToken();
  user.verifyToken = hash; user.verifyExpires = new Date(Date.now() + 24 * HOUR);
  await user.save();
  const link = `${clientUrl()}/verify-email/${raw}`;
  await sendMail({ to: user.email, subject: 'Verify your EventSphere account', html: emailHtml({
    title: 'Verify your email', intro: `Hi ${user.name.split(' ')[0]}, welcome to EventSphere! Please confirm your email address.`,
    buttonText: 'Verify email', buttonUrl: link, footer: `This link is valid for 24 hours. If the button does not work, open: ${link}` }) });
}

export const register = asyncHandler(async (req, res) => {
  const b = req.body;
  // never trust the role blindly: only these three can self-register (admin is created by seed script)
  if (!['attendee', 'participant', 'organizer'].includes(b.role)) throw new ApiError(400, 'Invalid role');
  if (await User.exists({ email: b.email })) throw new ApiError(409, 'An account with this email already exists');
  if (b.role === 'participant' && !b.companyName) throw new ApiError(400, 'Company name is required for participants');
  if (b.role === 'organizer' && !b.organizationName) throw new ApiError(400, 'Organization name is required for organizers');

  const user = await User.create({
    name: b.name, email: b.email, phone: b.phone, password: b.password, role: b.role,
    city: b.city, country: b.country,
    status: b.role === 'organizer' ? 'pending' : 'active',   // organizers wait for admin approval
    consentAcceptedAt: new Date(),
    profile: b.role === 'attendee' ? {} : {
      companyName: b.companyName, organizationName: b.organizationName,
      category: b.category, website: b.website, documents: b.documents || [],
    },
  });
  await sendVerification(user);

  if (user.role === 'organizer') {
    const admins = await User.find({ role: 'admin' }).select('_id');
    await Promise.all(admins.map((a) => notify(a._id, { title: 'New organizer waiting for approval', body: `${user.name} (${b.organizationName})`, type: 'approval', link: '/admin/users?status=pending' })));
  }
  res.status(201).json({ success: true, token: signToken(user), user,
    message: user.role === 'organizer' ? 'Registered. Your organizer account will be activated after admin approval.' : 'Registered successfully.' });
});

export const login = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+password +loginAttempts +lockUntil');
  if (user?.lockUntil && user.lockUntil > new Date()) throw new ApiError(429, 'Too many failed attempts. Please try again in 15 minutes or reset your password.', 'LOCKED');
  const ok = user ? await user.matchPassword(req.body.password) : await bcrypt.compare(req.body.password, DUMMY_HASH);
  if (!user || !ok) {
    if (user) {
      const attempts = (user.loginAttempts || 0) + 1;
      await User.updateOne({ _id: user._id }, attempts >= MAX_ATTEMPTS ? { $set: { loginAttempts: 0, lockUntil: new Date(Date.now() + LOCK_MS) } } : { $set: { loginAttempts: attempts } });
    }
    throw new ApiError(401, 'Invalid email or password');
  }
  if (user.loginAttempts || user.lockUntil) await User.updateOne({ _id: user._id }, { $set: { loginAttempts: 0 }, $unset: { lockUntil: '' } });
  if (user.status === 'blocked') throw new ApiError(403, 'Your account is blocked. Contact support.', 'BLOCKED');
  if (user.status === 'rejected') throw new ApiError(403, 'Your registration was rejected.', 'REJECTED');
  // pending organizers CAN log in so the frontend can show the "waiting for approval" page
  res.json({ success: true, token: signToken(user), user });
});

export const verifyEmail = asyncHandler(async (req, res) => {
  const user = await User.findOne({ verifyToken: hashToken(req.params.token), verifyExpires: { $gt: new Date() } }).select('+verifyToken +verifyExpires');
  if (!user) throw new ApiError(400, 'Verification link is invalid or expired');
  user.emailVerified = true; user.verifyToken = undefined; user.verifyExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Email verified' });
});

export const resendVerification = asyncHandler(async (req, res) => {
  if (req.user.emailVerified) throw new ApiError(400, 'Email already verified');
  await sendVerification(req.user);
  res.json({ success: true, message: 'Verification email sent' });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: (req.body.email || '').toLowerCase() });
  if (user) {
    const { raw, hash } = randomToken();
    user.resetToken = hash; user.resetExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();
    const link = `${clientUrl()}/reset-password/${raw}`;
    await sendMail({ to: user.email, subject: 'Reset your EventSphere password', html: emailHtml({
      title: 'Reset your password', intro: 'We received a request to reset your password. If it was not you, you can ignore this email.',
      buttonText: 'Choose a new password', buttonUrl: link, footer: `This link is valid for 15 minutes. If the button does not work, open: ${link}` }) });
  }
  // same answer whether the email exists or not (prevents account guessing)
  res.json({ success: true, message: 'If this email is registered, a reset link has been sent.' });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const user = await User.findOne({ resetToken: hashToken(req.params.token), resetExpires: { $gt: new Date() } }).select('+resetToken +resetExpires');
  if (!user) throw new ApiError(400, 'Reset link is invalid or expired');
  user.password = req.body.password; user.resetToken = undefined; user.resetExpires = undefined;
  await user.save();
  res.json({ success: true, message: 'Password updated. You can log in now.' });
});

export const me = asyncHandler(async (req, res) => res.json({ success: true, user: req.user }));

export const updateMe = asyncHandler(async (req, res) => {
  const u = req.user;
  Object.assign(u, pick(req.body, ['name', 'phone', 'city', 'country', 'avatar']));
  if (req.body.profile && u.role !== 'attendee') {
    const allowed = pick(req.body.profile, ['companyName', 'organizationName', 'category', 'website', 'description', 'logo', 'banner', 'products', 'contactPerson', 'socialLinks', 'documents']);
    if (allowed.website !== undefined) allowed.website = cleanUrl(allowed.website);                       // only http(s) links, never javascript:
    if (allowed.socialLinks) allowed.socialLinks = Object.fromEntries(Object.entries(allowed.socialLinks).map(([k, v]) => [k, cleanUrl(v)]));
    u.profile = { ...u.profile?.toObject?.(), ...allowed };
  }
  await u.save();
  res.json({ success: true, user: u });
});

export const changePassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+password');
  if (!(await user.matchPassword(req.body.currentPassword))) throw new ApiError(400, 'Current password is wrong');
  user.password = req.body.newPassword; await user.save();
  // every older token (other devices) is now invalid; give this device a fresh one
  res.json({ success: true, message: 'Password changed', token: signToken(user) });
});

// GDPR: user can delete own account (their tickets/orders stay for accounting but the account is removed)
export const deleteMe = asyncHandler(async (req, res) => {
  const u = req.user;
  if (u.role === 'admin') throw new ApiError(400, 'Admin account cannot be deleted here');
  // do not leave broken data behind: active events / bookings / tickets must be dealt with first
  if (u.role === 'organizer' && (await Event.exists({ organizer: u._id })))
    throw new ApiError(400, 'You still have events. Delete or cancel them first, or ask the admin to reassign them.');
  if (u.role === 'participant' && (await StallBooking.exists({ participant: u._id, status: { $in: ['pending', 'approved', 'paid'] } })))
    throw new ApiError(400, 'You still have active stall bookings. Cancel them first.');
  if (u.role === 'attendee') {
    const tickets = await Ticket.find({ attendee: u._id, status: 'valid' }).populate('event', 'endDate');
    if (tickets.some((t) => t.event && t.event.endDate > new Date())) throw new ApiError(400, 'You still have tickets for upcoming events. Cancel them first.');
  }
  await User.deleteOne({ _id: u._id });
  res.json({ success: true, message: 'Account deleted' });
});
