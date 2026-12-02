import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true },
  excerpt: String,
  content: { type: String, required: true },
  coverImage: String,
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event' },
  type: { type: String, enum: ['blog', 'news'], default: 'blog' },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
  tags: [String],
  status: { type: String, enum: ['draft', 'pending', 'published'], default: 'draft', index: true },
  featured: { type: Boolean, default: false },
  publishedAt: Date,
  views: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ status: 1, publishedAt: -1 });

export default mongoose.model('Blog', schema);
