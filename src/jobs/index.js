import cron from 'node-cron';
import { TicketOrder } from '../models/Ticket.js';
import Session from '../models/Session.js';
import { releaseInventory } from '../controllers/ticket.controller.js';
import { notify } from '../utils/notify.js';

export function startJobs() {
  // every 5 min: unpaid orders past their hold time (15 min, 35 min with Stripe) give their seats back
  cron.schedule('*/5 * * * *', async () => {
    try {
      const now = new Date();
      const old = await TicketOrder.find({ status: 'pending', $or: [{ expiresAt: { $lt: now } }, { expiresAt: { $exists: false }, createdAt: { $lt: new Date(now - 15 * 60 * 1000) } }] });
      for (const o of old) {
        const done = await TicketOrder.updateOne({ _id: o._id, status: 'pending' }, { status: 'expired' });
        if (done.modifiedCount) await releaseInventory(o);
      }
      if (old.length) console.log(`[jobs] expired ${old.length} unpaid order(s)`);
    } catch (e) { console.error('[jobs] expire orders:', e.message); }
  });

  // every minute: remind users 30 min before a session they registered for or bookmarked
  cron.schedule('* * * * *', async () => {
    try {
      const now = Date.now();
      const sessions = await Session.find({ cancelled: false, reminderSent: false,
        startTime: { $gt: new Date(now), $lte: new Date(now + 30 * 60 * 1000) } }).populate('event', 'title slug');
      for (const s of sessions) {
        const people = new Set([...s.registered, ...s.bookmarkedBy].map(String));
        await Promise.all([...people].map((id) => notify(id, { title: 'Session starting soon', body: `"${s.title}" starts at ${s.startTime.toLocaleTimeString()} in ${s.location}`, type: 'reminder', link: `/events/${s.event.slug}` })));
        s.reminderSent = true; await s.save();
      }
    } catch (e) { console.error('[jobs] reminders:', e.message); }
  });
}
