const express = require('express');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { initDb } = require('./db');
const { requireAuth } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 3001;

function parseTrustProxy(value) {
  if (!value || value === 'false') return false;
  if (value === 'true') return true;
  const asNumber = Number.parseInt(value, 10);
  if (String(asNumber) === value.trim()) return asNumber;
  return value.split(',').map((part) => part.trim()).filter(Boolean);
}

// In production the app is reached through Cloudflare and Nginx Proxy Manager.
// Configure Express before rate limiters so req.ip is derived from trusted
// proxy headers instead of treating every request as the proxy container.
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY || 'false');
if (trustProxy !== false) app.set('trust proxy', trustProxy);

function parseAllowedOrigins(value) {
  return String(value || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function allowedOriginConfig() {
  const configured = parseAllowedOrigins(process.env.ALLOWED_ORIGIN);
  if (configured.length > 0) return configured;
  if (process.env.PUBLIC_APP_URL) return [process.env.PUBLIC_APP_URL];
  return true;
}

function applySecurityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
    ].join('; '),
  );
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

app.use(applySecurityHeaders);
app.use(cors({ origin: allowedOriginConfig() }));
app.use(express.json({ limit: '5mb' }));

// General API rate limit — applied to all /api/* routes
// Login has its own stricter limiter (30 req / 30 min) defined in routes/auth.js
const apiRateLimitMax = Number.parseInt(process.env.API_RATE_LIMIT_MAX || '2000', 10);

if (!Number.isFinite(apiRateLimitMax) || apiRateLimitMax > 0) {
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: Number.isFinite(apiRateLimitMax) ? apiRateLimitMax : 2000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down and try again shortly.' },
  });
  app.use('/api', apiLimiter);
}

// API routes
const sessionRoundRoutes = require('./routes/session-rounds');
app.use('/api/auth', require('./routes/auth'));
app.use('/api/features', requireAuth, require('./routes/features'));
app.use('/api/clubs', requireAuth, require('./routes/clubs'));
app.use('/api/players', requireAuth, require('./routes/players'));
app.use('/api/sessions', requireAuth, require('./routes/sessions'));
app.use('/api/sessions', requireAuth, sessionRoundRoutes.sessionsRouter);
app.use('/api/session-rounds', requireAuth, sessionRoundRoutes.roundsRouter);
app.use('/api/session-round-courts', requireAuth, require('./routes/session-round-courts'));
app.use('/api/matches', requireAuth, require('./routes/matches'));
app.use('/api/planning-state', requireAuth, require('./routes/planning-state'));
app.use('/api/admin', requireAuth, require('./routes/admin'));
app.use('/api/account', requireAuth, require('./routes/account'));
app.use('/api/bug-reports', requireAuth, require('./routes/bug-reports'));
app.use('/api/notifications', requireAuth, require('./routes/notifications'));
app.use('/api/messages', requireAuth, require('./routes/messages'));
app.use('/api/opensports', requireAuth, require('./routes/opensports'));
app.use('/api/tournaments', requireAuth, require('./routes/tournaments'));
app.use('/api/public', require('./routes/public'));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Serve the built frontend for all non-API routes
const PUBLIC = path.join(__dirname, 'public');
app.use(express.static(PUBLIC));
app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC, 'index.html'));
});

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
  const messages = {
    400: 'Invalid request body.',
    413: 'Request is too large.',
    500: 'Something went wrong.',
  };
  if (status === 500) console.error('Unhandled request error:', err.stack || err);
  return res.status(status).json({ error: messages[status] ?? 'Request could not be processed.' });
});

if (require.main === module) {
  initDb();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pickleball server running on port ${PORT}`);
  });
}

module.exports = app;
