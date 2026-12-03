const expensesStore = require('../services/expensesStore');
const vehiclesStore = require('../services/vehiclesStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');
const rentalsStore = require('../services/rentalsStore');
const settingsStore = require('../services/settingsStore');
const { localIsoDate } = require('../services/dashboardMetrics');
const { round2, normalizeGstin, isValidGstin, rentalOutputGst } = require('../services/gst');

const router = asyncRouter();

router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json({ expenses: await expensesStore.list() });
});

// "GST charged on renting the vehicle": the output GST on every rental, one
// row per rental. Shown on the Expenses page as its own total - it is NOT an
// expense entry and is not added to the expense total. Uses the same rule as
// the GST set-off report (return invoice once returned, else the tax invoice
// raised at pickup), so the two pages always agree.
router.get('/rental-gst', async (req, res) => {
  const businessGstin = (await settingsStore.getBusiness()).gstin;
  const rentals = await rentalsStore.list();
  const entries = [];
  rentals.forEach((r) => {
    const { amount, date } = rentalOutputGst(r, businessGstin);
    if (!amount || !date) return;
    const returned = !!(r.actualReturn && r.actualReturn.settlement);
    entries.push({
      rentalId: r.id,
      agreementNo: `RNT-${r.serialNo}`,
      invoiceNo: returned ? `RV-${r.serialNo}` : `INV-RNT-${r.serialNo}`,
      date: localIsoDate(date),
      customerName: (r.secondParty && r.secondParty.name) || '',
      vehicleRegNo: (r.bike && r.bike.registrationNo) || '',
      returned,
      amount: round2(amount),
    });
  });
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.rentalId - a.rentalId);
  res.json({ entries });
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
