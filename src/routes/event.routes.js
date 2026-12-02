import { Router } from 'express';
import * as e from '../controllers/event.controller.js';
import * as st from '../controllers/stall.controller.js';
import * as se from '../controllers/session.controller.js';
import { protect, optionalAuth, authorize } from '../middleware/auth.js';

const r = Router();
const manage = [protect, authorize('organizer', 'admin')];

r.get('/', e.listEvents);
r.get('/mine', ...manage, e.myEvents);                 // must be before /:slug
r.post('/', ...manage, e.createEvent);
r.put('/:id', ...manage, e.updateEvent);
r.patch('/:id/status', ...manage, e.setStatus);
r.delete('/:id', ...manage, e.deleteEvent);

// floor plan / stalls of one event
r.get('/:eventId/stalls', optionalAuth, st.listStalls);
r.post('/:eventId/stalls', ...manage, st.createStalls);
r.put('/:eventId/stalls/:stallId', ...manage, st.updateStall);
r.delete('/:eventId/stalls/:stallId', ...manage, st.deleteStall);
r.post('/:eventId/stalls/:stallId/visit', optionalAuth, st.trackBoothVisit);

// schedule of one event
r.get('/:eventId/sessions', optionalAuth, se.listSessions);
r.post('/:eventId/sessions', ...manage, se.createSession);
r.put('/:eventId/sessions/:sessionId', ...manage, se.updateSession);
r.delete('/:eventId/sessions/:sessionId', ...manage, se.deleteSession);

r.get('/:slug', optionalAuth, e.getEvent);
export default r;
