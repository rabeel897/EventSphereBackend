import mongoose from 'mongoose';

const stallSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  number: { type: String, required: true },
  size: { type: String, default: '3m x 3m' },
  price: { type: Number, required: true, min: 0 },
  category: String,
  amenities: [String],
  position: { x: { type: Number, default: 0 }, y: { type: Number, default: 0 }, w: { type: Number, default: 1 }, h: { type: Number, default: 1 } },
  status: { type: String, enum: ['available', 'reserved', 'booked', 'blocked'], default: 'available', index: true },
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'StallBooking' },
}, { timestamps: true });
stallSchema.index({ event: 1, number: 1 }, { unique: true });

export default mongoose.model('Stall', stallSchema);
