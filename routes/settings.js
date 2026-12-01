const settingsStore = require('../services/settingsStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

router.use(requireAuth);

router.get('/', async (req, res) => {
  const { adminUsername } = await settingsStore.getCredentials();
  res.json({ business: await settingsStore.getBusiness(), adminUsername });
});

router.put('/business', async (req, res) => {
  const business = await settingsStore.updateBusiness(req.body || {});
  res.json({ ok: true, business });
});

router.post('/change-password', async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 4) {
    return res.status(400).json({ error: 'New password must be at least 4 characters.' });
  }
  if (!(await settingsStore.checkPassword(currentPassword || ''))) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }
  await settingsStore.changePassword(newPassword);
  res.json({ ok: true });
});

module.exports = router;
