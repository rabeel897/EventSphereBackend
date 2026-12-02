import 'dotenv/config';
import mongoose from 'mongoose';
import slugify from 'slugify';
import User from '../models/User.js';
import Category from '../models/Category.js';
import Event from '../models/Event.js';
import Stall from '../models/Stall.js';
import Session from '../models/Session.js';
import Blog from '../models/Blog.js';

const adminOnly = process.argv.includes('--admin-only');
const DEMO_PASSWORD = 'Demo@12345';
const day = 864e5;

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected. Seeding...');

  // 1. admin (always)
  const email = (process.env.ADMIN_EMAIL || 'admin@eventsphere.com').toLowerCase();
  if (!(await User.exists({ email }))) {
    await User.create({ name: process.env.ADMIN_NAME || 'Super Admin', email, password: process.env.ADMIN_PASSWORD || 'Admin@12345', role: 'admin', status: 'active', emailVerified: true });
    console.log(`Admin created: ${email}`);
  } else console.log('Admin already exists');
  if (adminOnly) return;

  // 2. categories
  const cats = {};
  const defs = [['Technology', 'event'], ['Automotive', 'event'], ['Fashion', 'event'], ['Food & Beverage', 'event'], ['Education', 'event'], ['Healthcare', 'event'],
    ['News', 'blog'], ['Tips', 'blog'], ['Announcements', 'blog'], ['Technology', 'exhibitor'], ['Food & Beverage', 'exhibitor'], ['Fashion', 'exhibitor']];
  for (const [name, type] of defs) {
    const slug = slugify(name, { lower: true, strict: true });
    cats[`${type}:${slug}`] = await Category.findOneAndUpdate({ type, slug }, { name, type, slug }, { upsert: true, new: true });
  }

  // 3. demo users
  const mk = async (data) => (await User.findOne({ email: data.email })) || User.create({ password: DEMO_PASSWORD, emailVerified: true, status: 'active', ...data });
  const organizer = await mk({ name: 'Ayesha Khan', email: 'organizer@demo.com', role: 'organizer', city: 'Karachi', country: 'Pakistan', profile: { organizationName: 'Expo Masters Pakistan' } });
  await mk({ name: 'Bilal Ahmed', email: 'participant@demo.com', role: 'participant', city: 'Lahore', country: 'Pakistan', profile: { companyName: 'TechNova Solutions', category: 'Technology', products: ['Cloud hosting', 'POS software'], description: 'Software company' } });
  await mk({ name: 'Sara Ali', email: 'attendee@demo.com', role: 'attendee', city: 'Karachi', country: 'Pakistan' });

  // 4. demo events
  if (!(await Event.exists({ organizer: organizer._id }))) {
    const events = [
      { title: 'Karachi Tech Expo 2027', theme: 'AI and the Future of Business', cat: 'technology', start: 30, len: 3, city: 'Karachi', venue: 'Expo Centre Karachi',
        description: 'Three days of technology exhibitions, workshops and keynote talks with 100+ exhibitors.' },
      { title: 'Lahore Food Festival', theme: 'Taste of Punjab', cat: 'food-beverage', start: 60, len: 2, city: 'Lahore', venue: 'Expo Centre Lahore',
        description: 'The biggest food and beverage trade show of Lahore.' },
    ];
    for (const e of events) {
      const ev = await Event.create({
        organizer: organizer._id, title: e.title, slug: slugify(e.title, { lower: true, strict: true }), theme: e.theme,
        category: cats[`event:${e.cat}`]._id, description: e.description,
        startDate: new Date(Date.now() + e.start * day), endDate: new Date(Date.now() + (e.start + e.len) * day),
        venue: { name: e.venue, address: 'Main Expo Road', city: e.city, country: 'Pakistan' }, status: 'published', featured: true,
        ticketTypes: [{ name: 'General', price: 500, quantity: 500 }, { name: 'VIP', price: 2500, quantity: 50 }, { name: 'Student', price: 0, quantity: 100 }],
      });
      const docs = [];
      for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) docs.push({ event: ev._id, number: `A${y * 6 + x + 1}`, price: 15000 + y * 2500, size: '3m x 3m', position: { x, y, w: 1, h: 1 }, amenities: ['Power', 'WiFi'] });
      await Stall.insertMany(docs);
      const s = ev.startDate.getTime();
      await Session.insertMany([
        { event: ev._id, title: 'Opening Keynote', location: 'Main Hall', startTime: new Date(s + 10 * 36e5), endTime: new Date(s + 11 * 36e5), speakers: [{ name: 'Dr. Usman Raza', designation: 'CEO, FutureTech' }], capacity: 300 },
        { event: ev._id, title: 'Startup Pitch Workshop', location: 'Hall B', startTime: new Date(s + 12 * 36e5), endTime: new Date(s + 14 * 36e5), speakers: [{ name: 'Mariam Sheikh', designation: 'Investor' }], capacity: 80 },
      ]);
    }
    await Blog.create({ title: '5 tips to get the most out of a trade show', slug: '5-tips-trade-show', excerpt: 'Plan, network and follow up.', content: 'Plan your day, meet exhibitors, collect cards and follow up within 48 hours.',
      author: organizer._id, type: 'blog', category: cats['blog:tips']._id, tags: ['tips', 'expo'], status: 'published', publishedAt: new Date() });
    console.log('Demo events, stalls, sessions and blog created');
  }
  console.log(`\nDemo logins (password ${DEMO_PASSWORD}):\n  organizer@demo.com\n  participant@demo.com\n  attendee@demo.com\n  Admin: ${email}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => mongoose.disconnect());
