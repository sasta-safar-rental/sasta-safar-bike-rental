const crypto = require('crypto');
const db = require('./db');

// Rentals live in the `rentals` table. id/token/status/customer/vehicle/
// created_at are columns; everything else (secondParty, bike snapshot,
// terms, delivery, signatures, PDF paths, actualReturn, documents, whatsapp...)
// is the JSONB `data` document. Records are returned in the same shape the
// app has always used: { id, serialNo, token, status, createdAt, ...data }.

// Keys stored in columns - never duplicated inside `data`.
const COLUMN_KEYS = ['id', 'serialNo', 'token', 'status', 'createdAt'];

function stripColumnKeys(obj) {
  const out = { ...obj };
  COLUMN_KEYS.forEach((k) => delete out[k]);
  return out;
}

function rowToRental(row) {
  if (!row) return null;
  return {
    ...row.data,
    id: row.id,
    serialNo: row.id,
    token: row.token,
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

const SELECT = 'SELECT id, token, status, created_at, data FROM rentals';

// The agreement number the next saved rental will get (display only).
async function peekNextSerial() {
  const { rows } = await db.query("SELECT last_value, is_called FROM rentals_id_seq");
  const { last_value: last, is_called: called } = rows[0];
  return called ? Number(last) + 1 : Number(last);
}

async function create(rentalData, client) {
  const data = stripColumnKeys(rentalData);
  const mobile = (data.secondParty && data.secondParty.mobile) || null;
  const vehicleId = (data.bike && data.bike.vehicleId) || null;
  const { rows } = await db.query(
    `INSERT INTO rentals (token, status, customer_mobile, vehicle_id, data)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, token, status, created_at, data`,
    [crypto.randomBytes(16).toString('hex'), rentalData.status || 'active', mobile, vehicleId, data],
    client,
  );
  return rowToRental(rows[0]);
}

async function list() {
  const { rows } = await db.query(`${SELECT} ORDER BY id DESC`);
  return rows.map(rowToRental);
}

async function listByMobile(mobile) {
  const { rows } = await db.query(`${SELECT} WHERE customer_mobile = $1 ORDER BY id DESC`, [String(mobile)]);
  return rows.map(rowToRental);
}

async function getById(id, client) {
  if (!Number.isInteger(Number(id))) return null;
  const { rows } = await db.query(`${SELECT} WHERE id = $1`, [Number(id)], client);
  return rowToRental(rows[0]);
}

async function getByToken(token) {
  const { rows } = await db.query(`${SELECT} WHERE token = $1`, [String(token)]);
  return rowToRental(rows[0]);
}

// Shallow-merges `patch` into the record (same semantics as the old
// Object.assign): `status` updates the column, other keys replace the
// matching top-level keys of the JSONB document. Atomic in the database.
async function updateRecord(id, patch, client) {
  const data = stripColumnKeys(patch);
  const { rows } = await db.query(
    `UPDATE rentals
        SET data = data || $2::jsonb,
            status = COALESCE($3, status)
      WHERE id = $1
      RETURNING id, token, status, created_at, data`,
    [Number(id), data, patch.status || null],
    client,
  );
  return rowToRental(rows[0]);
}

// Appends one uploaded document to the rental's `documents` array.
async function addDocument(id, doc) {
  const { rows } = await db.query(
    `UPDATE rentals
        SET data = jsonb_set(data, '{documents}', COALESCE(data->'documents', '[]'::jsonb) || $2::jsonb)
      WHERE id = $1
      RETURNING id, token, status, created_at, data`,
    [Number(id), JSON.stringify([doc])],
  );
  return rowToRental(rows[0]);
}

module.exports = { peekNextSerial, create, list, listByMobile, getById, getByToken, updateRecord, addDocument };
