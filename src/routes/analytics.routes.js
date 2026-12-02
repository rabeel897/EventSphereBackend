import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as c from '../controllers/analytics.controller.js';
import { protect, optionalAuth, authorize } from '../middleware/auth.js';

const r = Router();
const trackLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, skip: () => process.env.NODE_ENV === 'test', message: { success: false, message: 'Too many requests' } });
r.post('/track', trackLimiter, optionalAuth, c.track);
r.get('/organizer', protect, authorize('organizer'), c.organizerStats);
r.get('/event/:eventId', protect, authorize('organizer', 'admin'), c.eventStats);
r.get('/admin', protect, authorize('admin'), c.adminStats);
export default r;
