import { Router } from 'express';
import * as c from '../controllers/ticket.controller.js';
import { protect, authorize, requireVerified } from '../middleware/auth.js';

const r = Router();
const attendee = [protect, authorize('attendee')];
const manage = [protect, authorize('organizer', 'admin')];

r.post('/checkout', ...attendee, requireVerified, c.checkout);
r.get('/mine', ...attendee, c.myTickets);
r.get('/orders/mine', ...attendee, c.myOrders);
r.post('/orders/:id/pay', ...attendee, c.payOrder);
r.post('/orders/:id/confirm', ...attendee, c.confirmOrderPayment);
r.post('/orders/:id/cancel', ...attendee, c.cancelOrder);

r.get('/event/:eventId/attendees', ...manage, c.eventAttendees);
r.get('/event/:eventId/sales', ...manage, c.eventSales);
r.post('/checkin', ...manage, c.checkIn);
export default r;
