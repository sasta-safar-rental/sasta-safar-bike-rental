const otpStore = require('../services/otpStore');
const smsService = require('../services/smsService');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

router.use(requireAuth);

function isValidMobile(m) {
  return /^[6-9]\d{9}$/.test(String(m || '').trim());
}

router.post('/send', async (req, res) => {
  const mobile = String((req.body && req.body.mobile) || '').trim();
  if (!isValidMobile(mobile)) {
    return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  }

  try {
    const result = await smsService.sendOtp(mobile);
    await otpStore.createPendingVerification(mobile, result.verificationId);
    res.json({ ok: true, devMode: result.devMode, devOtp: result.devMode ? result.devOtp : undefined });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message || 'Failed to send OTP.' });
  }
});

router.post('/verify', async (req, res) => {
  const mobile = String((req.body && req.body.mobile) || '').trim();
  const code = String((req.body && req.body.otp) || '').trim();

  const verificationId = await otpStore.getPendingVerificationId(mobile);
  if (!verificationId) {
    return res.status(400).json({ error: 'No OTP was sent to this number, or it expired. Please request a new OTP.' });
  }

  try {
    const result = await smsService.validateOtp(mobile, verificationId, code);
    if (!result.verified) {
      return res.status(400).json({ error: result.message || 'Incorrect or expired OTP.' });
    }
    const verificationToken = await otpStore.markVerified(mobile);
    res.json({ ok: true, verificationToken });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'Failed to verify OTP.' });
  }
});

module.exports = router;
