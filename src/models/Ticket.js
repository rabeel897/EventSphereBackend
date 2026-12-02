import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  attendee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  items: [{ ticketType: String, quantity: Number, price: Number, _id: false }],
  total: { type: Number, required: true },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'refunded', 'failed'], default: 'pending' },
  paymentRef: String,
  status: { type: String, enum: ['pending', 'confirmed', 'cancelled', 'expired'], default: 'pending', index: true },
  expiresAt: Date,                       // unpaid orders give their seats back after this time
}, { timestamps: true });

const ticketSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'TicketOrder', required: true, index: true },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  attendee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ticketType: String,
  code: { type: String, required: true, unique: true },
  status: { type: String, enum: ['valid', 'cancelled'], default: 'valid' },
  checkedIn: { type: Boolean, default: false },
  checkedInAt: Date,
}, { timestamps: true });

export const TicketOrder = mongoose.model('TicketOrder', orderSchema);
export const Ticket = mongoose.model('Ticket', ticketSchema);
