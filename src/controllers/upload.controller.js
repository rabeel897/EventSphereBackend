import fs from 'fs';
import { ApiError } from '../utils/ApiError.js';
import { sniffType } from '../utils/fileType.js';

export const uploadFiles = (req, res) => {
  if (!req.files?.length) throw new ApiError(400, 'No file uploaded');
  // reject (and delete) the whole request if any file is not what it claims to be
  const bad = req.files.find((f) => sniffType(f.path) !== f.mimetype);
  if (bad) {
    req.files.forEach((f) => fs.unlink(f.path, () => {}));
    throw new ApiError(400, `"${bad.originalname}" does not look like a real ${bad.mimetype.split('/')[1].toUpperCase()} file`);
  }
  const base = process.env.API_URL || '';
  res.status(201).json({ success: true, files: req.files.map((f) => ({ url: `${base}/uploads/${f.filename}`, name: f.originalname, size: f.size, type: f.mimetype })) });
};
