import { Router } from 'express';
import * as a from '../controllers/admin.controller.js';
import { protect, authorize } from '../middleware/auth.js';

const r = Router();
r.use(protect, authorize('admin'));
r.get('/users', a.listUsers);
r.post('/users/admin', a.createAdminUser);
r.get('/users/:id', a.getUser);
r.patch('/users/:id', a.updateUser);
r.delete('/users/:id', a.deleteUser);
r.patch('/organizers/:id/approval', a.approveOrganizer);
r.patch('/events/:id/organizer', a.reassignEvent);
export default r;
