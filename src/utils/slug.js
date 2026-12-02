import slugify from 'slugify';
import crypto from 'crypto';

export async function uniqueSlug(Model, text) {
  const base = slugify(text, { lower: true, strict: true }) || 'item';
  let slug = base;
  while (await Model.exists({ slug })) slug = `${base}-${crypto.randomBytes(2).toString('hex')}`;
  return slug;
}
