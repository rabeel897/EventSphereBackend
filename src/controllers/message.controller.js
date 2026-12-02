import { Conversation, Message } from '../models/Message.js';
import User from '../models/User.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { assertId } from '../utils/helpers.js';
import { emitToUser } from '../sockets/index.js';
import { notify } from '../utils/notify.js';

async function postMessage(conv, sender, text) {
  const msg = await Message.create({ conversation: conv._id, sender: sender._id, text, readBy: [sender._id] });
  conv.lastMessage = text.slice(0, 120); conv.lastAt = new Date(); await conv.save();
  for (const p of conv.participants) {
    if (p.toString() === sender._id.toString()) continue;
    emitToUser(p.toString(), 'message:new', { conversationId: conv._id, message: msg });
    await notify(p, { title: `New message from ${sender.name}`, body: text.slice(0, 80), type: 'message', link: '/messages' });
  }
  return msg;
}

// start (or reuse) a conversation with another user and send the first message
export const startConversation = asyncHandler(async (req, res) => {
  const { toUserId, eventId, text } = req.body;
  assertId(toUserId, 'user id');
  if (!text?.trim()) throw new ApiError(400, 'Message cannot be empty');
  if (toUserId === req.user._id.toString()) throw new ApiError(400, 'You cannot message yourself');
  const other = await User.findById(toUserId).select('_id status');
  if (!other || other.status === 'blocked') throw new ApiError(404, 'User not found');
  let conv = await Conversation.findOne({ participants: { $all: [req.user._id, other._id], $size: 2 }, ...(eventId && { event: eventId }) });
  if (!conv) conv = await Conversation.create({ participants: [req.user._id, other._id], event: eventId });
  const message = await postMessage(conv, req.user, text.trim());
  res.status(201).json({ success: true, conversation: conv, message });
});

export const myConversations = asyncHandler(async (req, res) => {
  const items = await Conversation.find({ participants: req.user._id }).populate('participants', 'name avatar role profile.companyName').populate('event', 'title').sort({ lastAt: -1 });
  res.json({ success: true, items });
});

async function loadConv(req) {
  assertId(req.params.id, 'conversation id');
  const conv = await Conversation.findById(req.params.id);
  if (!conv || !conv.participants.some((p) => p.toString() === req.user._id.toString())) throw new ApiError(404, 'Conversation not found');
  return conv;
}

export const getMessages = asyncHandler(async (req, res) => {
  const conv = await loadConv(req);
  const items = await Message.find({ conversation: conv._id }).sort({ createdAt: 1 }).limit(300);
  await Message.updateMany({ conversation: conv._id, readBy: { $ne: req.user._id } }, { $addToSet: { readBy: req.user._id } });
  res.json({ success: true, items });
});

export const sendMessage = asyncHandler(async (req, res) => {
  const conv = await loadConv(req);
  if (!req.body.text?.trim()) throw new ApiError(400, 'Message cannot be empty');
  const message = await postMessage(conv, req.user, req.body.text.trim());
  res.status(201).json({ success: true, message });
});
