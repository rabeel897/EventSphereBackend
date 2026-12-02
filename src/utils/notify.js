import { Notification } from '../models/Misc.js';
import { emitToUser } from '../sockets/index.js';

// saves a notification and pushes it live through Socket.io
export async function notify(userId, { title, body, type = 'info', link }) {
  try {
    const n = await Notification.create({ user: userId, title, body, type, link });
    emitToUser(userId.toString(), 'notification:new', n);
    return n;
  } catch (e) { console.error('notify error:', e.message); }
}
