import { Router } from 'express';
import * as c from '../controllers/blog.controller.js';
import { protect, optionalAuth, authorize } from '../middleware/auth.js';

const r = Router();
const manage = [protect, authorize('organizer', 'admin')];
r.get('/', c.listBlogs);
r.get('/mine', ...manage, c.myBlogs);
r.get('/:slug', optionalAuth, c.getBlog);
r.post('/', ...manage, c.createBlog);
r.put('/:id', ...manage, c.updateBlog);
r.delete('/:id', ...manage, c.deleteBlog);
export default r;
