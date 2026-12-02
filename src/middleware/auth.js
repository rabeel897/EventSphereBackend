import User from '../models/User.js';
import { verifyJwt } from '../utils/token.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const getToken = (req) => {
  const h = req.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.split(' ')[1] : null;
};

async function loadUser(token) {
  const { id, iat } = verifyJwt(token);
  const user = await User.findById(id);
  if (!user) throw new ApiError(401, 'User no longer exists');
  if (user.passwordChangedAt && iat * 1000 < user.passwordChangedAt.getTime()) throw new ApiError(401, 'Your password was changed. Please log in again.');
  if (user.status === 'blocked') throw new ApiError(403, 'Your account is blocked. Contact support.', 'BLOCKED');
  if (user.status === 'rejected') throw new ApiError(403, 'Your registration was rejected.', 'REJECTED');
  return user;
}

export const protect = asyncHandler(async (req, res, next) => {
  const token = getToken(req);
  if (!token) throw new ApiError(401, 'Please log in first');
  try {
    req.user = await loadUser(token);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(401, 'Invalid or expired token');
  }
  next();
});

// attaches req.user when a valid token is sent, but never blocks the request
export const optionalAuth = asyncHandler(async (req, res, next) => {
  const token = getToken(req);
  if (token) { try { req.user = await loadUser(token); } catch { /* ignore */ } }
  next();
});

// role check. Pending organizers are stopped here with a clear code.
export const authorize = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) return next(new ApiError(403, 'You do not have permission for this action', 'FORBIDDEN'));
  if (req.user.status === 'pending') return next(new ApiError(403, 'Your account is waiting for admin approval', 'PENDING_APPROVAL'));
  next();
};

export const requireVerified = (req, res, next) => {
  if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true' && !req.user.emailVerified)
    return next(new ApiError(403, 'Please verify your email first', 'EMAIL_NOT_VERIFIED'));
  next();
};
