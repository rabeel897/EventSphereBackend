import './env.js';
import assert from 'node:assert/strict';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app.js';
import User from '../src/models/User.js';

export const PASSWORD = 'Test@12345';
export const V1 = '/api/v1';
export const api = () => request(app);
export const auth = (token) => ({ Authorization: `Bearer ${token}` });

let mem;
// Uses an in-memory MongoDB (downloaded once by mongodb-memory-server). Set TEST_MONGO_URI to use your own test database instead.
export async function startDb() {
  const uri = process.env.TEST_MONGO_URI || (mem = await MongoMemoryServer.create()).getUri();
  await mongoose.connect(uri);
  await Promise.all(Object.values(mongoose.connection.models).map((m) => m.init()));   // build the unique indexes
}
export async function stopDb() { await mongoose.disconnect(); if (mem) await mem.stop(); }
export async function resetDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

let counter = 0;
export const uid = () => `${Date.now().toString(36)}${++counter}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// registers through the real API (so validation and rules are exercised)
export async function registerUser(role = 'attendee', extra = {}) {
  const email = `${role}-${uid()}@test.com`;
  const body = {
    name: `${role} user`, email, password: PASSWORD, role, city: 'Karachi', country: 'Pakistan', confirmRole: true, consent: true,
    ...(role === 'participant' ? { companyName: 'ACME Ltd', category: 'Technology' } : {}),
    ...(role === 'organizer' ? { organizationName: 'Org Ltd', documents: ['/uploads/doc.pdf'] } : {}),
    ...extra,
  };
  const res = await api().post(`${V1}/auth/register`).send(body);
  assert.equal(res.status, 201, `register failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.token, user: res.body.user, email, body };
}

export async function makeAdmin() {
  const email = `admin-${uid()}@test.com`;
  await User.create({ name: 'Admin', email, password: PASSWORD, role: 'admin', status: 'active', emailVerified: true });
  const res = await api().post(`${V1}/auth/login`).send({ email, password: PASSWORD });
  assert.equal(res.status, 200);
  return { token: res.body.token, user: res.body.user, email };
}

// an organizer that is already approved
export async function makeOrganizer() {
  const o = await registerUser('organizer');
  await User.updateOne({ _id: o.user._id }, { status: 'active' });
  return o;
}

export async function createEvent(token, overrides = {}) {
  const start = new Date(Date.now() + 7 * 864e5);
  const end = new Date(start.getTime() + 8 * 36e5);
  const res = await api().post(`${V1}/events`).set(auth(token)).send({
    title: `Event ${uid()}`, description: 'A great event used for automated testing.', startDate: start.toISOString(), endDate: end.toISOString(),
    venue: { name: 'Expo Hall', city: 'Karachi' }, status: 'published',
    ticketTypes: [{ name: 'General', price: 500, quantity: 10 }, { name: 'Free', price: 0, quantity: 5 }], ...overrides,
  });
  assert.equal(res.status, 201, `createEvent failed: ${JSON.stringify(res.body)}`);
  return res.body.event;
}

export async function addStalls(token, eventId, { rows = 1, cols = 3, price = 1000 } = {}) {
  const res = await api().post(`${V1}/events/${eventId}/stalls`).set(auth(token)).send({ rows, cols, prefix: 'A', price });
  assert.equal(res.status, 201, `addStalls failed: ${JSON.stringify(res.body)}`);
  return res.body.items;
}

export const statuses = (results) => results.map((r) => r.status).sort((a, b) => a - b);
