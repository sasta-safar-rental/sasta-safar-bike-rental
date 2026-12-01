require('dotenv').config();
// Rental dates and times are Delhi wall-clock values, and hosts such as
// Railway run in UTC. Must be set before any date is created.
process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const path = require('path');

const db = require('./services/db');

const authRoutes = require('./routes/auth');
const rentalRoutes = require('./routes/rentals');
const adminRoutes = require('./routes/admin');
const otpRoutes = require('./routes/otp');
const vehicleRoutes = require('./routes/vehicles');
const settingsRoutes = require('./routes/settings');
const reportsRoutes = require('./routes/reports');
const expensesRoutes = require('./routes/expenses');
const paymentsRoutes = require('./routes/payments');

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Railway (and most PaaS hosts) terminate TLS at a proxy and forward plain
// HTTP internally, so Express needs this to trust X-Forwarded-Proto - without
// it, secure cookies below would never be seen as secure and session login
// would silently fail in production.
app.set('trust proxy', 1);

app.use(express.json({ limit: '15mb' }));

// Sessions live in Postgres (table "session"), so admin logins survive
// restarts/redeploys and work across replicas.
app.use(
  session({
    store: new PgSession({ pool: db.pool, tableName: 'session', createTableIfMissing: true }),
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 8, secure: 'auto', sameSite: 'lax' },
  })
);

// Healthcheck (railway.json) - also confirms the database is reachable.
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true });
  } catch (err) {
    res.status(503).json({ ok: false, error: 'database unavailable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/rentals', rentalRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/otp', otpRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/expenses', expensesRoutes);
app.use('/api/payments', paymentsRoutes);

app.use(express.static(path.join(__dirname, 'public')));

// Errors from async route handlers (see middleware/asyncRouter.js).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(`${req.method} ${req.originalUrl} failed:`, err);
  if (res.headersSent) return;
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload is too large.' });
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

if (isProduction && !process.env.SESSION_SECRET) {
  console.warn('WARNING: SESSION_SECRET is not set. Set it in your hosting provider\'s environment variables.');
}
if (isProduction && !process.env.DATA_DIR) {
  console.warn('WARNING: DATA_DIR is not set. Generated PDFs, signatures, photos and uploaded documents will be lost on the next deploy unless a persistent volume is mounted.');
}

// Apply the database schema before accepting traffic.
db.init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Sasta Safar Bike Rental app running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Could not initialise the database:', err.message);
    process.exit(1);
  });
