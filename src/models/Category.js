import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true },
  type: { type: String, enum: ['event', 'blog', 'exhibitor'], required: true },
  icon: String,
}, { timestamps: true });
schema.index({ type: 1, slug: 1 }, { unique: true });

export default mongoose.model('Category', schema);
