const crypto = require('crypto');
const db = require('./db');

// OTP verification sessions (table `otp_verifications`, one row per mobile).
// The actual OTP code lives on MessageCentral's servers - this only tracks
// which MessageCentral verificationId is pending for each mobile number, and
// (after a successful check) a short-lived local token gating one rental submission.

const PENDING_TTL_MS = 5 * 60 * 1000; // how long a sent OTP stays actionable
const VERIFICATION_TTL_MS = 30 * 60 * 1000; // once verified, usable for 30 minutes to submit one rental

// Replaces any earlier pending/verified session for this number - only the latest counts.
async function createPendingVerification(mobile, verificationId) {
  await db.query(
    `INSERT INTO otp_verifications (mobile, verification_id, expires_at, verified, verification_token, verified_expires_at, used, created_at)
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval, false, NULL, NULL, false, now())
     ON CONFLICT (mobile) DO UPDATE SET
       verification_id = EXCLUDED.verification_id, expires_at = EXCLUDED.expires_at, verified = false,
       verification_token = NULL, verified_expires_at = NULL, used = false, created_at = now()`,
    [mobile, verificationId, String(PENDING_TTL_MS)],
  );
}

async function getPendingVerificationId(mobile) {
  const { rows } = await db.query(
    'SELECT verification_id FROM otp_verifications WHERE mobile = $1 AND NOT verified AND expires_at > now()',
    [mobile],
  );
  return rows[0] ? rows[0].verification_id : null;
}

// Called once MessageCentral confirms the code was correct. Issues our own
// short-lived token so the rest of the app doesn't need to know anything
// about MessageCentral - it just checks this token like any other.
async function markVerified(mobile) {
  const token = crypto.randomBytes(16).toString('hex');
  const { rows } = await db.query(
    `UPDATE otp_verifications
        SET verified = true, verification_token = $2,
            verified_expires_at = now() + ($3 || ' milliseconds')::interval
      WHERE mobile = $1 AND NOT verified
      RETURNING verification_token`,
    [mobile, token, String(VERIFICATION_TTL_MS)],
  );
  return rows[0] ? rows[0].verification_token : null;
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

module.exports = { createPendingVerification, getPendingVerificationId, markVerified, consumeVerification };
