import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  title: { type: String, required: true, trim: true },
  description: String,
  speakers: [{ name: String, designation: String, bio: String, photo: String, _id: false }],
  location: { type: String, required: true },     // hall / room
  startTime: { type: Date, required: true },
  endTime: { type: Date, required: true },
  capacity: { type: Number, default: 0 },          // 0 = unlimited
  registered: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  bookmarkedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  reminderSent: { type: Boolean, default: false },
  cancelled: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ event: 1, startTime: 1 });

export default mongoose.model('Session', schema);
