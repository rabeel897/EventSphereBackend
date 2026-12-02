# EventSphere API (Step 1)

Node.js + Express + MongoDB REST API for the EventSphere Management platform.
Roles: `attendee`, `participant` (exhibitor), `organizer`, `admin`.

## Run it
```bash
npm install
cp .env.example .env        # then edit MONGO_URI and JWT_SECRET
npm run seed                # creates admin + categories + demo users/events/stalls/sessions/blog
npm run dev                 # http://localhost:5000/api/v1/health
```
You need Node 18+ and MongoDB (local, or a free Atlas cluster string in `MONGO_URI`).

Demo logins after `npm run seed` (password `Demo@12345`): `organizer@demo.com`, `participant@demo.com`, `attendee@demo.com`.
Admin: values of `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (default `admin@eventsphere.com` / `Admin@12345`).
Without SMTP settings, emails are printed in the console (verification links, tickets).

## Quick test (curl)
```bash
# login
curl -s -X POST localhost:5000/api/v1/auth/login -H "Content-Type: application/json" \
  -d '{"email":"attendee@demo.com","password":"Demo@12345"}'
# public events
curl -s "localhost:5000/api/v1/events?status=upcoming&limit=5"
```
Send the token as `Authorization: Bearer <token>`.

## Endpoints (base `/api/v1`)
| Area | Endpoints |
|---|---|
| Auth | POST `/auth/register`, `/auth/login`, `/auth/forgot-password`, `/auth/reset-password/:token`, `/auth/resend-verification`; GET `/auth/verify-email/:token`, `/auth/me`; PUT `/auth/me`, `/auth/change-password`; DELETE `/auth/me` |
| Events | GET `/events` (q, category, city, from, to, price, status, sort, page, limit), `/events/mine`, `/events/:slug`; POST `/events`; PUT `/events/:id`; PATCH `/events/:id/status`; DELETE `/events/:id` |
| Stalls | GET/POST `/events/:eventId/stalls` (POST = auto grid `{rows, cols, prefix, price}` or custom list); PUT/DELETE `/events/:eventId/stalls/:stallId`; POST `.../:stallId/visit` |
| Stall bookings | POST `/stall-bookings`; GET `/stall-bookings/mine`, `/stall-bookings/event/:eventId`; PATCH `/:id/decision` (approve/reject); POST `/:id/pay`, `/:id/cancel`, `/:id/force-cancel`; PUT `/:id/booth` |
| Tickets | POST `/tickets/checkout`; POST `/tickets/orders/:id/pay`, `/orders/:id/cancel`; GET `/tickets/mine`, `/tickets/orders/mine`, `/tickets/event/:eventId/attendees`, `/event/:eventId/sales`; POST `/tickets/checkin` |
| Schedule | GET/POST `/events/:eventId/sessions`; PUT/DELETE `.../:sessionId`; POST `/sessions/:id/register`, `/sessions/:id/bookmark`; GET `/sessions/mine` |
| Blogs/News | GET `/blogs`, `/blogs/mine`, `/blogs/:slug`; POST `/blogs`; PUT/DELETE `/blogs/:id` |
| Messages | POST `/conversations/start`; GET `/conversations`, `/conversations/:id/messages`; POST `/conversations/:id/messages` |
| Others | GET `/stats` (public counters), `/categories`, `/notifications` (+ `/read-all`, `/broadcast`), `/feedback`, `/contact`, `/exhibitors`, POST `/uploads` (multipart field `files`) |
| Analytics | GET `/analytics/organizer`, `/analytics/event/:eventId`, `/analytics/admin`; POST `/analytics/track` |
| Admin | GET `/admin/users`, `/admin/users/:id`; POST `/admin/users/admin`; PATCH `/admin/users/:id`, `/admin/organizers/:id/approval`, `/admin/events/:id/organizer`; DELETE `/admin/users/:id` |

## Socket.io events
Visitors who are not logged in may connect without a token to listen to public event rooms only.
Connect with `io(API_URL, { auth: { token } })`. Server emits: `notification:new`, `message:new`, and to event rooms (`socket.emit('event:join', eventId)`): `stalls:updated`, `schedule:updated`, `tickets:updated`, `event:updated`, `checkin`.

## Tests and security
`npm test` runs 15 unit tests and 81 integration tests (auth, permissions, stall booking and ticket race conditions, uploads, injection, XSS links). See `docs/SECURITY.md` for the security review, known limits and the production checklist.

## Important rules built in
- Register accepts only attendee / participant / organizer; **admin can never self-register**. Organizers start as `pending` until an admin approves them.
- An organizer can only change **their own** events and everything under them (stalls, sessions, bookings, check-in). Admin can manage all.
- Stalls are reserved atomically, so two participants cannot book the same stall. Ticket seats are decreased atomically, unpaid orders expire after 15 minutes.
- Payments: `PAYMENT_MODE=simulated` (default, demo) or `stripe`. For Stripe set `PAYMENT_MODE=stripe`, `STRIPE_SECRET_KEY=sk_test_...`, `STRIPE_CURRENCY=pkr`. The Pay endpoints then return `{ redirectUrl }` (Stripe Checkout); after payment the web app calls `POST /tickets/orders/:id/confirm` or `POST /stall-bookings/:id/confirm`, and the API verifies the session with Stripe (paid, same order, same amount) before issuing tickets. Unpaid orders are held 15 min (35 min with Stripe). Use the Stripe test card 4242 4242 4242 4242.
- Files are saved in `uploads/` (local). For production switch `src/middleware/upload.js` to Cloudinary/S3.
