import { Server } from 'socket.io';
import { verifyJwt } from '../utils/token.js';
import User from '../models/User.js';
import { allowedOrigins } from '../utils/origins.js';

let io = null;

export function initSockets(httpServer) {
  io = new Server(httpServer, { cors: { origin: allowedOrigins(), credentials: true }, maxHttpBufferSize: 1e5 });

  // JWT check on connection. No token = guest: allowed, but only to listen to public event rooms (ids only, nothing private).
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) { socket.user = null; return next(); }
      const { id, iat } = verifyJwt(token);
      const user = await User.findById(id).select('_id role status passwordChangedAt');
      if (!user || user.status === 'blocked') return next(new Error('Not allowed'));
      if (user.passwordChangedAt && iat * 1000 < user.passwordChangedAt.getTime()) return next(new Error('Please log in again'));
      socket.user = { id: user._id.toString(), role: user.role };
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.user) socket.join(`user:${socket.user.id}`);
    const ok = (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);     // only real ids may become room names
    socket.on('event:join', (eventId) => ok(eventId) && socket.join(`event:${eventId}`));
    socket.on('event:leave', (eventId) => ok(eventId) && socket.leave(`event:${eventId}`));
  });
  return io;
}

export const getIO = () => io;
export const emitToUser = (userId, name, data) => io?.to(`user:${userId}`).emit(name, data);
export const emitToEvent = (eventId, name, data) => io?.to(`event:${eventId}`).emit(name, data);
