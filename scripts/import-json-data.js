#!/usr/bin/env node
// One-time import of the old JSON-file data (rentals.json, vehicles.json,
// expenses.json, settings.json, customers.json) into PostgreSQL.
//
//   node scripts/import-json-data.js <folder-with-json-files> [--dry-run]
//
// - Uses DATABASE_URL (same as the app). Applies the schema first.
// - Keeps the original ids, so agreement / invoice numbers (RNT-<id>,
//   INV-RNT-<id>) carry on without gaps or duplicates, and moves each id
//   sequence past the highest imported id.
// - Refuses to run if rentals/vehicles/expenses already contain rows, so it
//   can't duplicate or overwrite live data.
// - File paths stored on rentals (PDFs, signatures, photos) are rewritten from
//   the source folder to DATA_DIR, so they point at the same files once those
//   files are copied to the new DATA_DIR.
// - OTP sessions are not imported (they expire within minutes anyway).
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const sourceDir = args.find((a) => !a.startsWith('--'));
if (!sourceDir) {
  console.error('Usage: node scripts/import-json-data.js <folder-with-json-files> [--dry-run]');
  process.exit(1);
}
const SOURCE = path.resolve(sourceDir);

const db = require('../services/db');
const vehiclesStore = require('../services/vehiclesStore');
const TARGET_DATA_DIR = require('../services/dataDir');

function readJson(name) {
  const file = path.join(SOURCE, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

// Rewrites an absolute path under the source folder to the same relative
// location under DATA_DIR (posix separators on Linux hosts).
function mapPath(p) {
  if (!p || typeof p !== 'string') return p;
  const normalized = path.resolve(p);
  const rel = path.relative(SOURCE, normalized);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return p; // not under the source folder
  return path.join(TARGET_DATA_DIR, rel);
}

function mapRentalPaths(r) {
  const out = { ...r };
  ['pdfPath', 'proformaPdfPath', 'returnPdfPath', 'customerPhotoPath'].forEach((k) => { if (out[k]) out[k] = mapPath(out[k]); });
  if (out.signatures) {
    out.signatures = {
      ...out.signatures,
      firstPartyImagePath: mapPath(out.signatures.firstPartyImagePath),
      secondPartyImagePath: mapPath(out.signatures.secondPartyImagePath),
    };
  }
  return out;
}

async function main() {
  const rentalsDb = readJson('rentals.json');
  const vehiclesDb = readJson('vehicles.json');
  const expensesDb = readJson('expenses.json');
  const settings = readJson('settings.json');
  const customersDb = readJson('customers.json');

  const rentals = (rentalsDb && rentalsDb.rentals) || [];
  const vehicles = (vehiclesDb && vehiclesDb.vehicles) || [];
  const expenses = (expensesDb && expensesDb.expenses) || [];
  const customers = Object.values((customersDb && customersDb.customers) || {});

  console.log(`Source: ${SOURCE}`);
  console.log(`Found: ${vehicles.length} vehicles, ${rentals.length} rentals, ${expenses.length} expenses, ${customers.length} customer photos, settings: ${settings ? 'yes' : 'no'}`);
  console.log(`File paths will be mapped to DATA_DIR: ${TARGET_DATA_DIR}`);

  await db.init();

  const counts = await db.query(
    'SELECT (SELECT count(*) FROM rentals) AS rentals, (SELECT count(*) FROM vehicles) AS vehicles, (SELECT count(*) FROM expenses) AS expenses',
  );
  const existing = counts.rows[0];
  if (Number(existing.rentals) || Number(existing.vehicles) || Number(existing.expenses)) {
    throw new Error(`Database is not empty (rentals: ${existing.rentals}, vehicles: ${existing.vehicles}, expenses: ${existing.expenses}). Import aborted - nothing changed.`);
  }

  if (dryRun) {
    console.log('Dry run - nothing written.');
    return;
  }

  await db.withTransaction(async (client) => {
    // Vehicles first (rentals and expenses reference them).
    const vehicleIds = new Set();
    for (const v of vehicles) {
      const keys = Object.keys(vehiclesStore.FIELDS);
      await client.query(
        `INSERT INTO vehicles (id, ${keys.map((k) => vehiclesStore.FIELDS[k]).join(', ')}, created_at)
         VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}, $${keys.length + 2})`,
        [
          v.id,
          ...keys.map((k) => vehiclesStore.toColumnValue(k, v[k] != null ? v[k] : (k === 'makeModel' ? `${v.make || ''} ${v.model || ''}`.trim() : undefined))),
          v.createdAt || new Date().toISOString(),
        ],
      );
      vehicleIds.add(v.id);
    }

    for (const r of rentals) {
      const { id, serialNo, token, status, createdAt, ...rest } = mapRentalPaths(r);
      if (serialNo != null && serialNo !== id) {
        console.warn(`  rental ${id}: serialNo ${serialNo} differs from id - the agreement number will become ${id}.`);
      }
      const vehicleId = rest.bike && vehicleIds.has(rest.bike.vehicleId) ? rest.bike.vehicleId : null;
      await client.query(
        `INSERT INTO rentals (id, token, status, customer_mobile, vehicle_id, created_at, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          token || require('crypto').randomBytes(16).toString('hex'),
          status || 'active',
          (rest.secondParty && rest.secondParty.mobile) || null,
          vehicleId,
          createdAt || new Date().toISOString(),
          rest,
        ],
      );
    }

    for (const e of expenses) {
      await client.query(
        `INSERT INTO expenses (id, category, amount, date, mode, note, gst_amount, supplier_gstin, vehicle_id, vehicle_reg_no, vehicle_make_model, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          e.id, e.category, Number(e.amount) || 0, e.date, e.mode || 'Cash', e.note || '',
          Number(e.gstAmount) || 0, e.supplierGstin || '',
          vehicleIds.has(e.vehicleId) ? e.vehicleId : null, e.vehicleRegNo || null, e.vehicleMakeModel || null,
          e.createdAt || new Date().toISOString(),
        ],
      );
    }

    for (const c of customers) {
      if (!/^\d{10}$/.test(String(c.mobile || ''))) continue;
      await client.query(
        `INSERT INTO customers (mobile, photo_file, photo_updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (mobile) DO UPDATE SET photo_file = EXCLUDED.photo_file, photo_updated_at = EXCLUDED.photo_updated_at`,
        [c.mobile, c.photoFile || null, c.photoUpdatedAt || null],
      );
    }

    if (settings) {
      if (settings.business) {
        await client.query(
          `INSERT INTO app_settings (key, value) VALUES ('business', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [settings.business],
        );
      }
      if (settings.adminUsername && settings.adminPasswordHash) {
        await client.query(
          `INSERT INTO app_settings (key, value) VALUES ('admin', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [{ adminUsername: settings.adminUsername, adminPasswordHash: settings.adminPasswordHash }],
        );
      }
    }

    // Continue numbering after the highest imported id (or the old nextId).
    const nextRental = Math.max((rentalsDb && rentalsDb.nextId) || 1, ...rentals.map((r) => r.id + 1), 1);
    const nextVehicle = Math.max((vehiclesDb && vehiclesDb.nextId) || 1, ...vehicles.map((v) => v.id + 1), 1);
    const nextExpense = Math.max((expensesDb && expensesDb.nextId) || 1, ...expenses.map((e) => e.id + 1), 1);
    await client.query("SELECT setval('rentals_id_seq', $1, false)", [nextRental]);
    await client.query("SELECT setval('vehicles_id_seq', $1, false)", [nextVehicle]);
    await client.query("SELECT setval('expenses_id_seq', $1, false)", [nextExpense]);
    console.log(`Next numbers: rental/agreement ${nextRental}, vehicle ${nextVehicle}, expense ${nextExpense}`);
  });

  console.log('Import complete.');
}

main()
  .catch((err) => {
    console.error('Import failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
