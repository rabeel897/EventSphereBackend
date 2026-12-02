import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as c from '../controllers/auth.controller.js';
import { protect } from '../middleware/auth.js';
import { validate, registerSchema, loginSchema, resetSchema, changePasswordSchema } from '../middleware/validate.js';

const r = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many attempts. Please try again later.' } });

r.post('/register', limiter, validate(registerSchema), c.register);
r.post('/login', limiter, validate(loginSchema), c.login);
r.get('/verify-email/:token', c.verifyEmail);
r.post('/resend-verification', protect, c.resendVerification);
r.post('/forgot-password', limiter, c.forgotPassword);
r.post('/reset-password/:token', limiter, validate(resetSchema), c.resetPassword);
r.get('/me', protect, c.me);                    // allowed for pending organizers too
r.put('/me', protect, c.updateMe);
r.put('/change-password', protect, validate(changePasswordSchema), c.changePassword);
r.delete('/me', protect, c.deleteMe);
export default r;
