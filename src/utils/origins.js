// CLIENT_URL may hold one address or several separated by commas.
export const allowedOrigins = () => (process.env.CLIENT_URL || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
// the first one is used when we put links in emails
export const clientUrl = () => allowedOrigins()[0] || 'http://localhost:5173';
