const crypto = require('crypto');
const db = require('./db');

// Editable business/account settings, stored as JSONB rows in `app_settings`:
//   key 'business' -> business info printed on documents
//   key 'admin'    -> { adminUsername, adminPasswordHash }
// Seeded once from .env + DEFAULT_BUSINESS the first time they are read;
// after that the database (Settings page) - not .env - is authoritative.

const DEFAULT_BUSINESS = {
  name: 'SASTA SAFAR BIKE RENTAL',
  parent: 'NCSS ENTERPRISES',
  tagline: 'AFFORDABLE  •  RELIABLE  •  CONVENIENT',
  city: 'IN DELHI',
  address: '1354, Bagichi Tan Sukh Rai, Ajmeri Gate, Delhi - 110006',
  phone: '9999927258',
  email: 'nimanshusgr18@gmail.com',
  gstin: '07AILPN1433B1ZN',
  authorizedSignatory: 'Nimanshu Sagar',
  bankName: '',
  bankAccountNo: '',
  bankIfsc: '',
  bankUpi: '',
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const hashBuffer = Buffer.from(hash, 'hex');
  const testHash = crypto.scryptSync(String(password), salt, 64);
  return hashBuffer.length === testHash.length && crypto.timingSafeEqual(hashBuffer, testHash);
}

async function getValue(key) {
  const { rows } = await db.query('SELECT value FROM app_settings WHERE key = $1', [key]);
  return rows[0] ? rows[0].value : null;
}

async function setValue(key, value) {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, value],
  );
}

// Inserts the value only if the key doesn't exist yet (first boot).
async function seedValue(key, value) {
  await db.query('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, value]);
}

async function getAdmin() {
  let admin = await getValue('admin');
  if (!admin) {
    await seedValue('admin', {
      adminUsername: process.env.ADMIN_USERNAME || 'admin',
      adminPasswordHash: hashPassword(process.env.ADMIN_PASSWORD || 'admin123'),
    });
    admin = await getValue('admin');
  }
  return admin;
}

// Defaults are merged under the stored values so fields added later still resolve.
async function getBusiness() {
  return { ...DEFAULT_BUSINESS, ...((await getValue('business')) || {}) };
}

async function updateBusiness(patch) {
  const stored = (await getValue('business')) || { ...DEFAULT_BUSINESS };
  const business = { ...stored, ...patch };
  await setValue('business', business);
  return { ...DEFAULT_BUSINESS, ...business };
}

async function getCredentials() {
  const admin = await getAdmin();
  return { adminUsername: admin.adminUsername, adminPasswordHash: admin.adminPasswordHash };
}

async function checkPassword(password) {
  const admin = await getAdmin();
  return verifyPassword(password, admin.adminPasswordHash);
}

async function changePassword(newPassword) {
  const admin = await getAdmin();
  await setValue('admin', { ...admin, adminPasswordHash: hashPassword(newPassword) });
}

async function changeUsername(newUsername) {
  const admin = await getAdmin();
  await setValue('admin', { ...admin, adminUsername: newUsername });
}

module.exports = {
  getBusiness,
  updateBusiness,
  getCredentials,
  checkPassword,
  changePassword,
  changeUsername,
};
