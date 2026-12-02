import jwt from 'jsonwebtoken';
import crypto from 'crypto';

export const signToken = (user) =>
  jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES || '7d' });

export const verifyJwt = (token) => jwt.verify(token, process.env.JWT_SECRET);

// random token for email verification / password reset. Only the hash is stored in DB.
export const randomToken = () => {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: crypto.createHash('sha256').update(raw).digest('hex') };
};
export const hashToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');
