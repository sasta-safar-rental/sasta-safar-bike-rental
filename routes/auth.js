const settingsStore = require('../services/settingsStore');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  const { adminUsername } = await settingsStore.getCredentials();

  if (username === adminUsername && (await settingsStore.checkPassword(password || ''))) {
    req.session.isAdmin = true;
    req.session.username = username;
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: 'Invalid username or password' });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/session', (req, res) => {
  res.json({ loggedIn: !!(req.session && req.session.isAdmin) });
});

module.exports = router;
