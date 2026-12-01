const db = require('./db');

// The vehicle fleet - one row per vehicle in the `vehicles` table.
// FIELDS maps the app's camelCase field names to columns; only these fields
// can be written (unknown keys in a PATCH body are ignored).
const FIELDS = {
  registrationNo: 'registration_no',
  make: 'make',
  model: 'model',
  makeModel: 'make_model',
  type: 'type',
  fuel: 'fuel',
  colour: 'colour',
  year: 'year',
  odometerReading: 'odometer_reading',
  status: 'status',
  ratePerDay: 'rate_per_day',
  ratePerHour: 'rate_per_hour',
  securityDeposit: 'security_deposit',
  insuranceValidTill: 'insurance_valid_till',
  pucValidTill: 'puc_valid_till',
  chassisNo: 'chassis_no',
  engineNo: 'engine_no',
  notes: 'notes',
};
const DATE_FIELDS = new Set(['insuranceValidTill', 'pucValidTill']);
const NUMBER_FIELDS = new Set(['year', 'odometerReading', 'ratePerDay', 'ratePerHour', 'securityDeposit']);

function rowToVehicle(row) {
  if (!row) return null;
  const v = { id: row.id };
  Object.entries(FIELDS).forEach(([key, col]) => { v[key] = row[col]; });
  // Dates are '' (not null) when unset, as the UI has always expected.
  DATE_FIELDS.forEach((k) => { if (!v[k]) v[k] = ''; });
  v.createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
  return v;
}

// Normalises a value for its column: '' dates -> NULL, numbers coerced.
function toColumnValue(key, value) {
  if (DATE_FIELDS.has(key)) return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : null;
  if (NUMBER_FIELDS.has(key)) {
    const n = Number(value);
    if (key === 'year') return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    if (key === 'odometerReading') return Number.isFinite(n) ? Math.round(n) : 0;
    return Number.isFinite(n) ? n : 0;
  }
  return value == null ? '' : String(value);
}

async function create(vehicle) {
  const values = {
    registrationNo: vehicle.registrationNo,
    make: vehicle.make || '',
    model: vehicle.model || '',
    makeModel: vehicle.makeModel || `${vehicle.make || ''} ${vehicle.model || ''}`.trim(),
    type: vehicle.type || 'Scooter',
    fuel: vehicle.fuel || 'Petrol',
    colour: vehicle.colour || '',
    year: vehicle.year || new Date().getFullYear(),
    odometerReading: vehicle.odometerReading || 0,
    status: vehicle.status || 'Available',
    ratePerDay: vehicle.ratePerDay || 0,
    ratePerHour: vehicle.ratePerHour || 0,
    securityDeposit: vehicle.securityDeposit || 0,
    insuranceValidTill: vehicle.insuranceValidTill || '',
    pucValidTill: vehicle.pucValidTill || '',
    chassisNo: vehicle.chassisNo || '',
    engineNo: vehicle.engineNo || '',
    notes: vehicle.notes || '',
  };
  const keys = Object.keys(FIELDS);
  const { rows } = await db.query(
    `INSERT INTO vehicles (${keys.map((k) => FIELDS[k]).join(', ')})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})
     RETURNING *`,
    keys.map((k) => toColumnValue(k, values[k])),
  );
  return rowToVehicle(rows[0]);
}

async function list() {
  const { rows } = await db.query('SELECT * FROM vehicles ORDER BY registration_no');
  return rows.map(rowToVehicle);
}

// forUpdate: lock the row until the surrounding transaction ends, so two
// rentals can't grab the same vehicle at once.
async function getById(id, client, { forUpdate = false } = {}) {
  if (!Number.isInteger(Number(id))) return null;
  const { rows } = await db.query(
    `SELECT * FROM vehicles WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [Number(id)],
    client,
  );
  return rowToVehicle(rows[0]);
}

async function update(id, patch, client) {
  if (!Number.isInteger(Number(id))) return null;
  const keys = Object.keys(patch || {}).filter((k) => FIELDS[k]);
  if (!keys.length) return getById(id, client);
  const { rows } = await db.query(
    `UPDATE vehicles SET ${keys.map((k, i) => `${FIELDS[k]} = $${i + 2}`).join(', ')}
      WHERE id = $1 RETURNING *`,
    [Number(id), ...keys.map((k) => toColumnValue(k, patch[k]))],
    client,
  );
  return rowToVehicle(rows[0]);
}

function updateStatus(id, status, client) {
  return update(id, { status }, client);
}

module.exports = { create, list, getById, update, updateStatus, FIELDS, toColumnValue };
