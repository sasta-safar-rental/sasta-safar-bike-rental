const otpStore = require('../services/otpStore');
const whatsappService = require('../services/whatsappService');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

router.use(requireAuth);

function isValidMobile(m) {
  return /^[6-9]\d{9}$/.test(String(m || '').trim());
}

// Lets the New Rental form know whether to show the OTP step.
router.get('/status', (req, res) => {
  res.json({ enabled: whatsappService.OTP_ENABLED, channel: 'whatsapp' });
});

router.use((req, res, next) => {
  if (!whatsappService.OTP_ENABLED) {
    return res.status(400).json({ error: 'OTP verification is turned off.' });
  }
  next();
});

router.post('/send', async (req, res) => {
  const mobile = String((req.body && req.body.mobile) || '').trim();
  if (!isValidMobile(mobile)) {
    return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  }

  const wait = await otpStore.resendWaitSeconds(mobile);
  if (wait > 0) {
    return res.status(429).json({ error: `Please wait ${wait} seconds before requesting another OTP.` });
  }

  const code = await otpStore.createCode(mobile);
  try {
    const result = await whatsappService.sendOtp(mobile, code);
    res.json({
      ok: true,
      channel: 'whatsapp',
      expiresInMinutes: otpStore.CODE_TTL_MS / 60000,
      devMode: result.devMode,
      devOtp: result.devMode ? code : undefined,
    });
  } catch (err) {
    console.error(`WhatsApp OTP to ${mobile} failed:`, err.message);
    await otpStore.discardCode(mobile).catch(() => {});
    res.status(502).json({ error: `Could not send the OTP on WhatsApp: ${err.message}` });
  }
});

router.post('/verify', async (req, res) => {
  const mobile = String((req.body && req.body.mobile) || '').trim();
  const code = String((req.body && req.body.otp) || '').trim();
  if (!isValidMobile(mobile) || !/^\d{4,8}$/.test(code)) {
    return res.status(400).json({ error: 'Enter the OTP sent to the customer.' });
  }

  const result = await otpStore.verifyCode(mobile, code);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ ok: true, verificationToken: result.token });
});

module.exports = router;
