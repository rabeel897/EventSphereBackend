import mongoose from 'mongoose';

const ticketTypeSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1 },
  sold: { type: Number, default: 0 },
  remaining: { type: Number },            // quantity - sold, decreased atomically at checkout
  description: String,
}, { _id: false });

const eventSchema = new mongoose.Schema({
  organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  slug: { type: String, required: true, unique: true },
  theme: String,
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
  description: { type: String, required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  venue: { name: String, address: String, city: { type: String, index: true }, country: String },
  banner: String,
  gallery: [String],
  promoVideo: String,
  floorPlanImage: String,
  ticketTypes: [ticketTypeSchema],
  status: { type: String, enum: ['draft', 'published', 'cancelled', 'completed'], default: 'draft', index: true },
  featured: { type: Boolean, default: false },
  views: { type: Number, default: 0 },
}, { timestamps: true });

eventSchema.index({ status: 1, startDate: 1 });
eventSchema.index({ title: 'text', description: 'text', theme: 'text' });

eventSchema.pre('validate', function (next) {
  if (this.endDate && this.startDate && this.endDate < this.startDate) return next(new Error('End date must be after start date'));
  this.ticketTypes.forEach((t) => { if (t.remaining === undefined || t.remaining === null) t.remaining = t.quantity - (t.sold || 0); });
  next();
});

export default mongoose.model('Event', eventSchema);
