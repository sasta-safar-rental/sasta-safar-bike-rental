const expensesStore = require('../services/expensesStore');
const vehiclesStore = require('../services/vehiclesStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');
const { round2, normalizeGstin, isValidGstin } = require('../services/gst');

const router = asyncRouter();

router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json({ expenses: await expensesStore.list() });
});

router.post('/', async (req, res) => {
  const body = req.body || {};
  const amount = Number(body.amount);
  if (!body.category || !amount || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date || ''))) {
    return res.status(400).json({ error: 'Category, a positive amount, and a date are required.' });
  }

  const gstAmount = body.category === 'GST Payment' ? 0 : round2(Number(body.gstAmount) || 0);
  if (gstAmount < 0 || gstAmount >= amount) {
    return res.status(400).json({ error: 'GST amount must be less than the total amount.' });
  }
  const supplierGstin = gstAmount ? normalizeGstin(body.supplierGstin) : '';
  if (supplierGstin && !isValidGstin(supplierGstin)) {
    return res.status(400).json({ error: 'Supplier GSTIN is not valid.' });
  }

  let vehicleSnapshot = {};
  if (body.vehicleId) {
    const vehicle = await vehiclesStore.getById(body.vehicleId);
    if (!vehicle) return res.status(400).json({ error: 'Selected vehicle was not found.' });
    vehicleSnapshot = {
      vehicleId: vehicle.id,
      vehicleRegNo: vehicle.registrationNo,
      vehicleMakeModel: vehicle.makeModel,
    };
  }

  const expense = await expensesStore.create({
    category: String(body.category).trim(),
    amount,
    date: body.date,
    mode: (body.mode || 'Cash').trim(),
    note: (body.note || '').trim(),
    gstAmount,
    supplierGstin,
    ...vehicleSnapshot,
  });
  res.json({ ok: true, expense });
});

router.delete('/:id', async (req, res) => {
  const removed = await expensesStore.remove(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Expense not found' });
  res.json({ ok: true });
});

module.exports = router;
