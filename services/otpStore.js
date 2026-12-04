const crypto = require('crypto');
const db = require('./db');

// OTP verification sessions (table `otp_verifications`, one row per mobile).
// The app generates the code, sends it on WhatsApp and keeps only a keyed
// hash of it here. A correct code issues a short-lived token that gates one
// rental submission.

const CODE_TTL_MS = 5 * 60 * 1000; // a sent code works for 5 minutes
const VERIFICATION_TTL_MS = 30 * 60 * 1000; // once verified, usable for 30 minutes to submit one rental
const RESEND_COOLDOWN_MS = 30 * 1000; // minimum gap between two codes to one number
const MAX_ATTEMPTS = 5; // wrong guesses allowed per code

const HASH_KEY = process.env.SESSION_SECRET || 'dev-secret-change-me';

function hashCode(mobile, code) {
  return crypto.createHmac('sha256', HASH_KEY).update(`${mobile}:${code}`).digest('hex');
}

function generateCode() {
  return String(crypto.randomInt(100000, 1000000));
}

// Seconds the caller must still wait before another code can be sent (0 = now).
async function resendWaitSeconds(mobile) {
  const { rows } = await db.query(
    `SELECT CEIL(EXTRACT(EPOCH FROM (created_at + ($2 || ' milliseconds')::interval - now()))) AS wait
       FROM otp_verifications WHERE mobile = $1 AND NOT verified`,
    [mobile, String(RESEND_COOLDOWN_MS)],
  );
  return rows[0] ? Math.max(0, Number(rows[0].wait) || 0) : 0;
}

// Stores a new code for this number, replacing any earlier pending/verified
// session - only the latest code counts. Returns the plain code to send.
async function createCode(mobile) {
  const code = generateCode();
  await db.query(
    `INSERT INTO otp_verifications (mobile, verification_id, code_hash, attempts, expires_at, verified, verification_token, verified_expires_at, used, created_at)
     VALUES ($1, 'local', $2, 0, now() + ($3 || ' milliseconds')::interval, false, NULL, NULL, false, now())
     ON CONFLICT (mobile) DO UPDATE SET
       verification_id = 'local', code_hash = EXCLUDED.code_hash, attempts = 0, expires_at = EXCLUDED.expires_at,
       verified = false, verification_token = NULL, verified_expires_at = NULL, used = false, created_at = now()`,
    [mobile, hashCode(mobile, code), String(CODE_TTL_MS)],
  );
  return code;
}

// Removes a pending code (e.g. when sending it failed), so the next send is
// not held back by the resend cooldown.
async function discardCode(mobile) {
  await db.query('DELETE FROM otp_verifications WHERE mobile = $1 AND NOT verified', [mobile]);
}

// Checks a code. Returns { token } on success, or { error } with a message
// for the admin. Every wrong guess counts towards MAX_ATTEMPTS.
async function verifyCode(mobile, code) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT code_hash, attempts, expires_at > now() AS live FROM otp_verifications WHERE mobile = $1 AND NOT verified FOR UPDATE',
      [mobile],
    );
    const row = rows[0];
    if (!row || !row.code_hash || !row.live) {
      return { error: 'No OTP was sent to this number, or it expired. Please request a new OTP.' };
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      return { error: 'Too many wrong attempts. Please request a new OTP.' };
    }

    const expected = Buffer.from(row.code_hash, 'hex');
    const given = Buffer.from(hashCode(mobile, String(code || '').trim()), 'hex');
    if (!crypto.timingSafeEqual(expected, given)) {
      await client.query('UPDATE otp_verifications SET attempts = attempts + 1 WHERE mobile = $1', [mobile]);
      const left = MAX_ATTEMPTS - row.attempts - 1;
      return { error: left > 0 ? `Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Please request a new OTP.' };
    }

    const token = crypto.randomBytes(16).toString('hex');
    await client.query(
      `UPDATE otp_verifications
          SET verified = true, code_hash = NULL, verification_token = $2,
              verified_expires_at = now() + ($3 || ' milliseconds')::interval
        WHERE mobile = $1`,
      [mobile, token, String(VERIFICATION_TTL_MS)],
    );
    return { token };
  });
}

// Checks the (mobile, token) pair is a valid, unexpired, not-yet-used
// verification, and marks it used so it can't be replayed for another rental.
// Single UPDATE, so two simultaneous submissions can't both consume it.
async function consumeVerification(mobile, verificationToken, client) {
  if (!mobile || !verificationToken) return false;
  const { rowCount } = await db.query(
    `UPDATE otp_verifications SET used = true
      WHERE mobile = $1 AND verification_token = $2 AND verified AND NOT used AND verified_expires_at > now()`,
    [mobile, verificationToken],
    client,
  );
  return rowCount === 1;
}

module.exports = { CODE_TTL_MS, resendWaitSeconds, createCode, discardCode, verifyCode, consumeVerification };
