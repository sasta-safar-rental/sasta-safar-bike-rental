const fs = require('fs');
const path = require('path');
const db = require('./db');

// Per-customer data that isn't tied to one rental - currently the profile
// photo. The row lives in the `customers` table (keyed by the OTP-verified
// 10-digit mobile); the image file itself stays on disk under DATA_DIR.
const DATA_DIR = require('./dataDir');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos', 'customers');

const MOBILE_PATTERN = /^\d{10}$/;
const PHOTO_DATA_URL = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/;

function isValidMobile(mobile) {
  return MOBILE_PATTERN.test(String(mobile || ''));
}

function rowToCustomer(row) {
  if (!row) return null;
  return {
    mobile: row.mobile,
    photoFile: row.photo_file,
    photoUpdatedAt: row.photo_updated_at ? new Date(row.photo_updated_at).toISOString() : null,
  };
}

async function get(mobile) {
  if (!isValidMobile(mobile)) return null;
  const { rows } = await db.query('SELECT * FROM customers WHERE mobile = $1', [mobile]);
  return rowToCustomer(rows[0]);
}

// Saves/replaces the customer's photo. Returns the stored record, or null if
// the mobile number or image data is invalid.
async function setPhoto(mobile, dataUrl) {
  if (!isValidMobile(mobile)) return null;
  const match = PHOTO_DATA_URL.exec(String(dataUrl || ''));
  if (!match) return null;

  if (!fs.existsSync(PHOTOS_DIR)) fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  const ext = match[1] === 'png' ? 'png' : 'jpg';
  const photoFile = `${mobile}.${ext}`;
  // Remove a previous photo saved under the other extension.
  ['jpg', 'png'].filter((e) => e !== ext).forEach((e) => {
    const old = path.join(PHOTOS_DIR, `${mobile}.${e}`);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  });
  fs.writeFileSync(path.join(PHOTOS_DIR, photoFile), Buffer.from(match[2], 'base64'));

  const { rows } = await db.query(
    `INSERT INTO customers (mobile, photo_file, photo_updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (mobile) DO UPDATE SET photo_file = EXCLUDED.photo_file, photo_updated_at = now()
     RETURNING *`,
    [mobile, photoFile],
  );
  return rowToCustomer(rows[0]);
}

// Absolute path of the customer's photo, or null if none is stored.
async function getPhotoPath(mobile) {
  const rec = await get(mobile);
  if (!rec || !rec.photoFile) return null;
  const filePath = path.join(PHOTOS_DIR, rec.photoFile);
  return fs.existsSync(filePath) ? filePath : null;
}

module.exports = { isValidMobile, get, setPhoto, getPhotoPath };
