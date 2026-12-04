// PostgreSQL connection pool + schema, shared by every store in services/.
//
// Set DATABASE_URL (Railway injects it from the Postgres service). The schema
// below is applied on startup and is idempotent, so a fresh database is
// ready as soon as the app boots.
//
// Design: core fields that are queried, joined or must stay consistent are
// real columns (with keys/foreign keys); the rental's nested document
// (customer, vehicle snapshot, terms, return settlement, document list...)
// lives in a JSONB column, so the rest of the app keeps working with the
// same object shape it always has.
const { Pool, types } = require('pg');

// Return NUMERIC (money) and BIGINT as JS numbers instead of strings.
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
// DATE as the plain 'YYYY-MM-DD' string the app already uses (no timezone shifts).
types.setTypeParser(1082, (v) => v);

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Point it at a PostgreSQL database (see .env.example).');
}

// Railway's private network (*.railway.internal) and localhost don't use SSL;
// anything else (e.g. Railway's public proxy URL) does. DATABASE_SSL=true/false overrides.
function sslSetting(url) {
  if (process.env.DATABASE_SSL === 'true') return { rejectUnauthorized: false };
  if (process.env.DATABASE_SSL === 'false') return false;
  const host = new URL(url).hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.railway.internal')) return false;
  return { rejectUnauthorized: false }; // Railway's Postgres uses a self-signed certificate
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: sslSetting(process.env.DATABASE_URL),
  max: Number(process.env.DATABASE_POOL_MAX) || 10,
});
pool.on('error', (err) => console.error('Unexpected PostgreSQL pool error:', err.message));

function query(text, params, client) {
  return (client || pool).query(text, params);
}

// Runs fn(client) inside BEGIN/COMMIT; rolls back if it throws.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS app_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vehicles (
  id                    SERIAL PRIMARY KEY,
  registration_no       TEXT NOT NULL,
  make                  TEXT NOT NULL DEFAULT '',
  model                 TEXT NOT NULL DEFAULT '',
  make_model            TEXT NOT NULL DEFAULT '',
  type                  TEXT NOT NULL DEFAULT 'Scooter',
  fuel                  TEXT NOT NULL DEFAULT 'Petrol',
  colour                TEXT NOT NULL DEFAULT '',
  year                  INTEGER,
  odometer_reading      INTEGER NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'Available',
  rate_per_day          NUMERIC(12,2) NOT NULL DEFAULT 0,
  rate_per_hour         NUMERIC(12,2) NOT NULL DEFAULT 0,
  security_deposit      NUMERIC(12,2) NOT NULL DEFAULT 0,
  insurance_valid_till  DATE,
  puc_valid_till        DATE,
  chassis_no            TEXT NOT NULL DEFAULT '',
  engine_no             TEXT NOT NULL DEFAULT '',
  notes                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  mobile            TEXT PRIMARY KEY,
  photo_file        TEXT,
  photo_updated_at  TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- id doubles as the agreement serial number (RNT-<id>, INV-RNT-<id>), so it
-- comes from a sequence: unique and increasing even under concurrent saves.
CREATE TABLE IF NOT EXISTS rentals (
  id               SERIAL PRIMARY KEY,
  token            TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL DEFAULT 'active',
  customer_mobile  TEXT,
  vehicle_id       INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  data             JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS rentals_customer_mobile_idx ON rentals (customer_mobile);
CREATE INDEX IF NOT EXISTS rentals_status_idx ON rentals (status);
CREATE INDEX IF NOT EXISTS rentals_vehicle_id_idx ON rentals (vehicle_id);

CREATE TABLE IF NOT EXISTS expenses (
  id                  SERIAL PRIMARY KEY,
  category            TEXT NOT NULL,
  amount              NUMERIC(12,2) NOT NULL,
  date                DATE NOT NULL,
  mode                TEXT NOT NULL DEFAULT 'Cash',
  note                TEXT NOT NULL DEFAULT '',
  gst_amount          NUMERIC(12,2) NOT NULL DEFAULT 0,
  supplier_gstin      TEXT NOT NULL DEFAULT '',
  vehicle_id          INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
  vehicle_reg_no      TEXT,
  vehicle_make_model  TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses (date);

CREATE TABLE IF NOT EXISTS otp_verifications (
  mobile               TEXT PRIMARY KEY,
  verification_id      TEXT NOT NULL,
  expires_at           TIMESTAMPTZ NOT NULL,
  verified             BOOLEAN NOT NULL DEFAULT false,
  verification_token   TEXT,
  verified_expires_at  TIMESTAMPTZ,
  used                 BOOLEAN NOT NULL DEFAULT false,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- OTP codes are generated by the app (sent on WhatsApp): only a keyed hash
-- is kept, with a wrong-attempt counter. verification_id is a leftover from
-- the former SMS provider.
ALTER TABLE otp_verifications ADD COLUMN IF NOT EXISTS code_hash TEXT;
ALTER TABLE otp_verifications ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
`;

let readyPromise = null;

// Applies the schema once per process. Safe to call repeatedly.
function init() {
  if (!readyPromise) {
    readyPromise = withTransaction(async (client) => {
      // Serialise concurrent boots (e.g. two replicas) applying the schema.
      await client.query('SELECT pg_advisory_xact_lock(7307241)');
      await client.query(SCHEMA);
    }).catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

module.exports = { pool, query, withTransaction, init };
