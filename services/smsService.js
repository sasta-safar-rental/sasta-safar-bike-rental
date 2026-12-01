// MessageCentral (cpaas.messagecentral.com) OTP verification.
//
// MessageCentral generates and checks the OTP on its own servers - we never
// see or compare the actual digits ourselves. sendOtp() gives back a
// verificationId; validateOtp() is later called with that same id plus the
// code the customer read out, and MessageCentral tells us if it was right.
//
// Docs: https://www.messagecentral.com/resource-center-articles/sms-verification-apis-with-node-js
const BASE_URL = process.env.MESSAGECENTRAL_BASE_URL || 'https://cpaas.messagecentral.com';
const CUSTOMER_ID = process.env.MESSAGECENTRAL_CUSTOMER_ID;
const AUTH_TOKEN = process.env.MESSAGECENTRAL_AUTH_TOKEN;
const COUNTRY_CODE = process.env.MESSAGECENTRAL_COUNTRY_CODE || '91';

const DEV_MODE = !(CUSTOMER_ID && AUTH_TOKEN);

async function sendOtp(mobile) {
  if (DEV_MODE) {
    const otp = String(Math.floor(1000 + Math.random() * 9000));
    console.log(`[DEV MODE] OTP for ${mobile}: ${otp} (MessageCentral credentials not configured)`);
    return { devMode: true, verificationId: `dev-${otp}`, devOtp: otp };
  }

  const url = new URL('/verification/v3/send', BASE_URL);
  url.searchParams.set('countryCode', COUNTRY_CODE);
  url.searchParams.set('customerId', CUSTOMER_ID);
  url.searchParams.set('flowType', 'SMS');
  url.searchParams.set('mobileNumber', mobile);

  const res = await fetch(url, {
    method: 'POST',
    headers: { accept: '*/*', authToken: AUTH_TOKEN },
  });
  const json = await res.json().catch(() => ({}));
  const data = json.data || {};

  if (!res.ok || json.responseCode !== 200 || !data.verificationId) {
    throw new Error(data.errorMessage || json.message || 'MessageCentral rejected the OTP send request.');
  }

  return { devMode: false, verificationId: data.verificationId };
}

async function validateOtp(mobile, verificationId, code) {
  if (DEV_MODE) {
    const expected = String(verificationId).replace('dev-', '');
    return { verified: code === expected, message: code === expected ? null : 'Incorrect OTP.' };
  }

  const url = new URL('/verification/v3/validateOtp', BASE_URL);
  url.searchParams.set('countryCode', COUNTRY_CODE);
  url.searchParams.set('mobileNumber', mobile);
  url.searchParams.set('verificationId', verificationId);
  url.searchParams.set('customerId', CUSTOMER_ID);
  url.searchParams.set('code', code);

  const res = await fetch(url, {
    method: 'GET',
    headers: { accept: '*/*', authToken: AUTH_TOKEN },
  });
  const json = await res.json().catch(() => ({}));
  const data = json.data || {};

  if (data.verificationStatus === 'VERIFICATION_COMPLETED') {
    return { verified: true };
  }
  return { verified: false, message: data.errorMessage || 'Incorrect or expired OTP.' };
}

module.exports = { sendOtp, validateOtp, DEV_MODE };
