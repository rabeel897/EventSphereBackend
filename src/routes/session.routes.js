import { Router } from 'express';
import * as c from '../controllers/session.controller.js';
import { protect, authorize } from '../middleware/auth.js';

const r = Router();
r.get('/mine', protect, c.mySessions);
r.post('/:sessionId/register', protect, authorize('attendee', 'participant'), c.toggleRegister);
r.post('/:sessionId/bookmark', protect, authorize('attendee', 'participant'), c.toggleBookmark);
export default r;
