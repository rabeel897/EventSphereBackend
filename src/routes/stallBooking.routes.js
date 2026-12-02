import { Router } from 'express';
import * as c from '../controllers/stall.controller.js';
import { protect, authorize } from '../middleware/auth.js';

const r = Router();
const participant = [protect, authorize('participant')];
const manage = [protect, authorize('organizer', 'admin')];

r.post('/', ...participant, c.createBooking);
r.get('/mine', ...participant, c.myBookings);
r.get('/event/:eventId', ...manage, c.eventBookings);
r.patch('/:id/decision', ...manage, c.decideBooking);
r.post('/:id/force-cancel', ...manage, c.forceCancelBooking);
r.post('/:id/pay', ...participant, c.payBooking);
r.post('/:id/confirm', ...participant, c.confirmBookingPayment);
r.post('/:id/cancel', ...participant, c.cancelBooking);
r.put('/:id/booth', ...participant, c.updateBooth);
export default r;
