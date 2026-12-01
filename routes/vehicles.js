const vehiclesStore = require('../services/vehiclesStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json({ vehicles: await vehiclesStore.list() });
});

router.post('/', async (req, res) => {
  const body = req.body || {};
  const registrationNo = (body.registrationNo || '').trim();
  const make = (body.make || '').trim();
  const model = (body.model || '').trim();
  if (!registrationNo || !make || !model) {
    return res.status(400).json({ error: 'Registration No., Make, and Model are required.' });
  }
  const vehicle = await vehiclesStore.create({
    registrationNo,
    make,
    model,
    makeModel: `${make} ${model}`.trim(),
    type: body.type,
    fuel: body.fuel,
    colour: (body.colour || '').trim(),
    year: body.year ? Number(body.year) : undefined,
    odometerReading: body.odometerReading ? Number(body.odometerReading) : 0,
    status: body.status,
    ratePerDay: body.ratePerDay ? Number(body.ratePerDay) : 0,
    ratePerHour: body.ratePerHour ? Number(body.ratePerHour) : 0,
    securityDeposit: body.securityDeposit ? Number(body.securityDeposit) : 0,
    insuranceValidTill: (body.insuranceValidTill || '').trim(),
    pucValidTill: (body.pucValidTill || '').trim(),
    chassisNo: (body.chassisNo || '').trim(),
    engineNo: (body.engineNo || '').trim(),
    notes: (body.notes || '').trim(),
  });
  res.json({ ok: true, vehicle });
});

router.patch('/:id', async (req, res) => {
  const vehicle = await vehiclesStore.update(req.params.id, req.body || {});
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  res.json({ ok: true, vehicle });
});

module.exports = router;
