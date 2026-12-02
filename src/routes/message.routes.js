import { Router } from 'express';
import * as c from '../controllers/message.controller.js';
import { protect, authorize } from '../middleware/auth.js';

const r = Router();
r.use(protect, authorize('attendee', 'participant', 'organizer', 'admin'));
r.post('/start', c.startConversation);
r.get('/', c.myConversations);
r.get('/:id/messages', c.getMessages);
r.post('/:id/messages', c.sendMessage);
export default r;
