import { ApiError } from './ApiError.js';

export const pageParams = (query, defLimit = 12) => {
  const page = Math.max(parseInt(query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit) || defLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
};

export const pageResult = (items, total, { page, limit }) => ({
  items, total, page, limit, pages: Math.ceil(total / limit) || 1,
});

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const assertId = (id, label = 'id') => {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw new ApiError(400, `Invalid ${label}`);
};

// only http(s) links are kept (blocks javascript:, data: ... in links shown to other users)
export const cleanUrl = (v) => (typeof v === 'string' && /^https?:\/\/[^\s<>"']+$/i.test(v.trim()) ? v.trim().slice(0, 300) : '');

export const pick = (obj, keys) =>
  keys.reduce((o, k) => (obj[k] !== undefined ? { ...o, [k]: obj[k] } : o), {});
