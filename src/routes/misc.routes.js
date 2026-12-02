import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as m from '../controllers/misc.controller.js';
import * as st from '../controllers/stall.controller.js';
import { uploadFiles } from '../controllers/upload.controller.js';
import { upload } from '../middleware/upload.js';
import { protect, optionalAuth, authorize } from '../middleware/auth.js';

export const categories = Router()
  .get('/', m.listCategories)
  .post('/', protect, authorize('admin'), m.createCategory)
  .put('/:id', protect, authorize('admin'), m.updateCategory)
  .delete('/:id', protect, authorize('admin'), m.deleteCategory);

export const notifications = Router()
  .use(protect)
  .get('/', m.myNotifications)
  .post('/broadcast', authorize('organizer', 'admin'), m.broadcast)
  .patch('/read-all', m.markAllRead)
  .patch('/:id/read', m.markRead);

export const feedback = Router()
  .post('/', protect, m.createFeedback)
  .get('/mine', protect, m.myFeedback)
  .get('/', protect, authorize('admin', 'organizer'), m.listFeedback)
  .patch('/:id', protect, authorize('admin'), m.updateFeedback);

const contactLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, skip: () => process.env.NODE_ENV === 'test', message: { success: false, message: 'Too many messages. Try again later.' } });
export const contact = Router()
  .post('/', contactLimiter, m.createContact)
  .get('/', protect, authorize('admin'), m.listContacts)
  .patch('/:id', protect, authorize('admin'), m.replyContact);

export const stats = Router().get('/', m.publicStats);

export const exhibitors = Router().get('/', st.listExhibitors);

// registration needs to upload documents before the account exists, so uploads are public but rate limited
// logged-out visitors get a much smaller allowance than logged-in users
const guestLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, skip: () => process.env.NODE_ENV === 'test', message: { success: false, message: 'Too many uploads. Please log in or try again later.' } });
const userLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 100, skip: () => process.env.NODE_ENV === 'test', message: { success: false, message: 'Too many uploads. Try again later.' } });
export const uploads = Router().post('/', optionalAuth, (req, res, next) => (req.user ? userLimiter : guestLimiter)(req, res, next), upload, uploadFiles);
