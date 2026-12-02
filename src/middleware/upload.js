import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import { ApiError } from '../utils/ApiError.js';
export { sniffType } from '../utils/fileType.js';

const dir = path.resolve('uploads');
fs.mkdirSync(dir, { recursive: true });

const IMAGES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const DOCS = { ...IMAGES, 'application/pdf': '.pdf' };
const ALL = { ...DOCS, 'video/mp4': '.mp4', 'video/webm': '.webm' };

const make = (allowed, { files, mb }) => multer({
  storage: multer.diskStorage({
    destination: dir,
    // the stored name and extension never come from the user
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + allowed[file.mimetype]),
  }),
  limits: { fileSize: mb * 1024 * 1024, files },
  fileFilter: (req, file, cb) => (allowed[file.mimetype] ? cb(null, true) : cb(new ApiError(400, 'This file type is not allowed'))),
});

// visitors who are not logged in (registration documents): images + PDF, 3 files, 10 MB each
const guestUpload = make(DOCS, { files: 3, mb: 10 });
// logged-in users: also videos, 10 files, 25 MB each
const userUpload = make(ALL, { files: 10, mb: 25 });

export const upload = (req, res, next) => (req.user ? userUpload : guestUpload).array('files', req.user ? 10 : 3)(req, res, next);
