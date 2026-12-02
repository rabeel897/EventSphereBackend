# EventSphere - Security Review (Step 10)

Scope: the whole API (`eventsphere-api`) and the web app (`eventsphere-web`). Method: read every controller, route, middleware and every place user text is shown; fix what was found; add tests so it cannot come back.

## 1. Problems found and fixed

| # | Problem | Why it mattered | Fix | Test |
|---|---|---|---|---|
| 1 | **Race conditions**: confirming/cancelling orders, stall bookings and check-in were "read, then write" | Two requests at the same moment could issue tickets twice, give seats back twice (overselling), or let one QR code in twice | Every state change is now one atomic database update that only succeeds from the expected state (`findOneAndUpdate({status:'pending'}, ...)`). Stalls are released only if they still belong to that booking | `tickets.test.js`, `stalls.test.js` (parallel requests) |
| 2 | Public **exhibitors list exposed verification documents** | Anyone could download ID cards / company papers uploaded at registration | The list selects only public profile fields | `authorization.test.js` |
| 3 | **`javascript:` links** accepted in the website / social fields and shown as clickable links | Stored XSS: clicking runs a script as the site and can steal the login token | API accepts only `http(s)` (validation + `cleanUrl`); the web app only renders links through `safeUrl` | `helpers.test.js`, `security.test.js`, `safeUrl.test.js` |
| 4 | **Uploads trusted the browser's file type**; guests could upload large files and videos | HTML or scripts disguised as images, disk filling | Real file signature (magic bytes) is checked, bad files are deleted; guests: images/PDF only, 3 files, 10 MB, 10 uploads/hour; stored names are random | `fileType.test.js`, `security.test.js` |
| 5 | **Old login tokens kept working after a password change/reset** | A stolen token stayed valid forever (7 days) | `passwordChangedAt`: older tokens are refused (also for Socket.io); the device that changed the password gets a fresh token | `auth.test.js` |
| 6 | **No brute-force protection per account**, login timing revealed which emails exist | Password guessing, account enumeration | 8 wrong passwords lock the account for 15 minutes; a dummy password hash is compared for unknown emails | `auth.test.js` |
| 7 | **Draft events' floor plan and schedule were readable by id** | Unpublished information leaked | Only the owner and admins can read them until the event is published | `authorization.test.js` |
| 8 | Contact-reply email put admin text into HTML unescaped | HTML injection in email | All email text goes through the escaping template | `email.test.js` |
| 9 | Socket.io accepted any room name and large messages; CORS allowed one origin only | Abuse / deployment trouble | Room ids must be real ids, 100 KB message limit, several allowed origins (`CLIENT_URL=a,b`) | `email.test.js` (origins) |
| 10 | Tracking endpoint had no own limit | Analytics spam | 60 requests/minute/IP | - |

## 2. Already in place (verified in the review)
- Passwords hashed with bcrypt (cost 12); reset and verification tokens stored only as hashes, valid 15 min / 24 h, single use.
- Role whitelist at registration (`admin` can never self-register), organizer starts `pending`; role and status can only be changed by an admin; profile updates copy only allowed fields.
- Every organizer action goes through one ownership check (`loadManagedEvent`); every query for a participant/attendee is filtered by their own id.
- NoSQL injection: `express-mongo-sanitize` plus typed validation; search text is regex-escaped; sort/limit/page are whitelisted/clamped.
- Prices and totals are always calculated on the server (the client cannot send a price or amount).
- Stripe: the browser is never trusted; the API asks Stripe if the session is paid, for the same order and amount.
- Helmet security headers, CORS limited to the web app, JSON body limit 1 MB, rate limits (global, login/register, contact, uploads, tracking), generic error messages in production, no stack traces.
- The web app never injects user text as HTML (`dangerouslySetInnerHTML` is used only with fixed text in the code).

## 3. OWASP Top 10 (2021) at a glance
| Risk | Status |
|---|---|
| A01 Broken access control | Ownership + role checks on every route, tested with a permission matrix |
| A02 Cryptographic failures | bcrypt, hashed tokens, HTTPS required in production (see checklist) |
| A03 Injection | Sanitizer + validation + escaped regex + escaped email HTML; React escapes output |
| A04 Insecure design | Atomic stock/booking transitions, server-side pricing, hold-and-expire for unpaid orders |
| A05 Security misconfiguration | Helmet, strict CORS; **you must set the production values below** |
| A06 Vulnerable components | Run `npm audit` and update regularly (see checklist) |
| A07 Identification and authentication failures | Lockout, token invalidation, strong password rule, email verification (enable in production) |
| A08 Software and data integrity | Payment verified with the provider, uploads verified by content |
| A09 Logging and monitoring failures | Request logs (morgan). No audit trail yet: see "known limits" |
| A10 SSRF | The API makes outgoing requests only to Stripe's fixed address |

## 4. Known limits (decide before a real launch)
1. **Login token is kept in the browser's localStorage.** Any XSS bug could read it. We removed the XSS paths we found and use `safeUrl`, but for a real business consider httpOnly cookies, and add the Content-Security-Policy below.
2. **Uploads are stored on the server disk and public.** Fine for a project. For production use object storage (S3/Cloudinary), delete files that nobody references any more, and scan documents for malware.
3. **Email verification is optional by default.** Set `REQUIRE_EMAIL_VERIFICATION=true` in production.
4. **No CAPTCHA** on register/contact. Add one if bots appear.
5. **Stripe is confirmed when the customer returns to the site.** If the customer closes the tab right after paying, the order is not confirmed until they open the payment page again. Add a Stripe webhook (`checkout.session.completed`) for full reliability.
6. **No audit log** of admin actions, and no two-factor login for admins.
7. **Cron jobs** (expire unpaid orders, session reminders) run inside the API process: run a single API instance, or move them to a worker.
8. Rate limits are per IP and kept in memory: behind a proxy set `trust proxy` correctly (done: 1 hop) and use a shared store (Redis) if you run several instances.

## 5. Production checklist
- [ ] HTTPS everywhere (certificate + redirect), HSTS on the web host
- [ ] `NODE_ENV=production`, a long random `JWT_SECRET` (32+ chars, never in Git), `CLIENT_URL` = the real web address(es)
- [ ] MongoDB: separate user with minimum rights, IP allow-list, backups switched on, never expose port 27017
- [ ] `REQUIRE_EMAIL_VERIFICATION=true`, real SMTP, SPF/DKIM for the sender domain
- [ ] `PAYMENT_MODE=stripe` with live keys only on the server; webhook added
- [ ] `npm audit --omit=dev` in both projects: fix high/critical findings; repeat monthly
- [ ] Change the seeded admin password; delete the demo users (`*@demo.com`)
- [ ] Security headers on the web host (template below) and a limit on upload size at the proxy (25 MB)
- [ ] Run `npm test` (API), `npm test` and `npm run e2e` (web) before every release

### Content-Security-Policy template for the web host (replace the two API addresses, then test in the browser console)
```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://API.YOURDOMAIN.COM; media-src 'self' https://API.YOURDOMAIN.COM; connect-src 'self' https://API.YOURDOMAIN.COM wss://API.YOURDOMAIN.COM; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://checkout.stripe.com
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(self), microphone=(), geolocation=()
```
(`camera=(self)` is needed for the QR check-in scanner.)

## 6. Running the tests
- API: `npm test` in `eventsphere-api`. Unit tests need nothing. Integration tests start their own in-memory MongoDB (downloaded once, about 100 MB) or use `TEST_MONGO_URI=mongodb://127.0.0.1:27017/eventsphere_test` if you prefer your own test database.
- Web unit tests: `npm test` in `eventsphere-web`.
- Browser tests: start the API (`npm run seed`, `npm run dev`) and the web (`npm run dev`), then `npx playwright install chromium` once, then `npm run e2e`. Reports are in `playwright-report/`.
