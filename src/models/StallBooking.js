import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  participant: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  stalls: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Stall' }],
  boothDetails: {
    boothName: String, products: [String], description: String,
    staff: [{ name: String, phone: String }], needs: String, brochure: String, gallery: [String],
  },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'paid', 'cancelled'], default: 'pending', index: true },
  rejectReason: String,
  amount: { type: Number, required: true },
  paymentRef: String,
  paidAt: Date,
  decidedAt: Date,
}, { timestamps: true });

export default mongoose.model('StallBooking', schema);
