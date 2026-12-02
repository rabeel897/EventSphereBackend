import Blog from '../models/Blog.js';
import Event from '../models/Event.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { uniqueSlug } from '../utils/slug.js';
import { pageParams, pageResult, escapeRegex, pick, assertId } from '../utils/helpers.js';

const FIELDS = ['title', 'excerpt', 'content', 'coverImage', 'event', 'type', 'category', 'tags'];

export const listBlogs = asyncHandler(async (req, res) => {
  const { q, category, tag, type, event, featured } = req.query;
  const filter = { status: 'published' };
  if (q) filter.title = new RegExp(escapeRegex(q), 'i');
  if (category) filter.category = category;
  if (tag) filter.tags = tag;
  if (type) filter.type = type;
  if (event) filter.event = event;
  if (featured === 'true') filter.featured = true;
  const pg = pageParams(req.query, 9);
  const [items, total] = await Promise.all([
    Blog.find(filter).select('-content').populate('author', 'name avatar').populate('category', 'name slug').populate('event', 'title slug')
      .sort({ publishedAt: -1 }).skip(pg.skip).limit(pg.limit),
    Blog.countDocuments(filter),
  ]);
  res.json({ success: true, ...pageResult(items, total, pg) });
});

export const getBlog = asyncHandler(async (req, res) => {
  const blog = await Blog.findOne({ slug: req.params.slug }).populate('author', 'name avatar').populate('category', 'name slug').populate('event', 'title slug');
  const canSee = req.user && (req.user.role === 'admin' || blog?.author._id.toString() === req.user._id.toString());
  if (!blog || (blog.status !== 'published' && !canSee)) throw new ApiError(404, 'Post not found');
  if (blog.status === 'published') Blog.updateOne({ _id: blog._id }, { $inc: { views: 1 } }).exec();
  const related = await Blog.find({ status: 'published', _id: { $ne: blog._id }, $or: [{ category: blog.category?._id }, { tags: { $in: blog.tags } }] })
    .select('title slug coverImage publishedAt').sort({ publishedAt: -1 }).limit(3);
  res.json({ success: true, blog, related });
});

export const myBlogs = asyncHandler(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { author: req.user._id };
  const items = await Blog.find(filter).select('-content').populate('event', 'title').sort({ createdAt: -1 });
  res.json({ success: true, items });
});

async function checkEventOwnership(user, eventId) {
  if (user.role === 'admin' || !eventId) return;
  assertId(eventId, 'event id');
  const ev = await Event.findById(eventId).select('organizer');
  if (!ev || ev.organizer.toString() !== user._id.toString()) throw new ApiError(403, 'You can only write news for your own events');
}

function resolveStatus(user, wanted, current = 'draft') {
  if (user.role === 'admin') return wanted || current;
  // organizers can never publish directly unless the platform allows it
  if (wanted === 'published') return process.env.ORGANIZER_BLOG_AUTO_PUBLISH === 'true' ? 'published' : 'pending';
  return wanted === 'pending' ? 'pending' : current === 'published' ? 'published' : 'draft';
}

export const createBlog = asyncHandler(async (req, res) => {
  const data = pick(req.body, FIELDS);
  await checkEventOwnership(req.user, data.event);
  const status = resolveStatus(req.user, req.body.status);
  const blog = await Blog.create({ ...data, slug: await uniqueSlug(Blog, data.title || 'post'), author: req.user._id, status,
    publishedAt: status === 'published' ? new Date() : undefined,
    featured: req.user.role === 'admin' ? !!req.body.featured : false });
  res.status(201).json({ success: true, blog });
});

export const updateBlog = asyncHandler(async (req, res) => {
  const blog = await Blog.findById(req.params.id);
  if (!blog) throw new ApiError(404, 'Post not found');
  if (req.user.role !== 'admin' && blog.author.toString() !== req.user._id.toString()) throw new ApiError(403, 'Not your post');
  const data = pick(req.body, FIELDS);
  if (data.event) await checkEventOwnership(req.user, data.event);
  Object.assign(blog, data);
  if (req.body.status) {
    const status = resolveStatus(req.user, req.body.status, blog.status);
    if (status === 'published' && blog.status !== 'published') blog.publishedAt = new Date();
    blog.status = status;
  }
  if (req.user.role === 'admin' && req.body.featured !== undefined) blog.featured = !!req.body.featured;
  await blog.save();
  res.json({ success: true, blog });
});

export const deleteBlog = asyncHandler(async (req, res) => {
  const blog = await Blog.findById(req.params.id);
  if (!blog) throw new ApiError(404, 'Post not found');
  if (req.user.role !== 'admin' && blog.author.toString() !== req.user._id.toString()) throw new ApiError(403, 'Not your post');
  await blog.deleteOne();
  res.json({ success: true });
});
