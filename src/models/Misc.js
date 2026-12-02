import mongoose from 'mongoose';
const { Schema } = mongoose;

export const Notification = mongoose.model('Notification', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true },
  body: String,
  type: { type: String, default: 'info' },
  link: String,
  read: { type: Boolean, default: false },
}, { timestamps: true }));

export const Feedback = mongoose.model('Feedback', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  event: { type: Schema.Types.ObjectId, ref: 'Event' },
  type: { type: String, enum: ['review', 'suggestion', 'issue'], default: 'review' },
  rating: { type: Number, min: 1, max: 5 },
  message: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: ['new', 'in_progress', 'resolved'], default: 'new' },
}, { timestamps: true }));

export const ContactMessage = mongoose.model('ContactMessage', new Schema({
  name: { type: String, required: true }, email: { type: String, required: true },
  subject: String, message: { type: String, required: true, maxlength: 3000 },
  status: { type: String, enum: ['new', 'in_progress', 'resolved'], default: 'new' },
  reply: String,
}, { timestamps: true }));

export const AnalyticsEvent = mongoose.model('AnalyticsEvent', new Schema({
  event: { type: Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  type: { type: String, enum: ['view', 'boothVisit', 'sessionJoin', 'checkIn', 'exhibitorView'], required: true },
  ref: { type: Schema.Types.ObjectId },      // stall / session / user the action is about
  user: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: { createdAt: true, updatedAt: false } }));
