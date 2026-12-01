const rentalsStore = require('../services/rentalsStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');
const metrics = require('../services/dashboardMetrics');
const dateUtils = require('../services/dateUtils');
const settingsStore = require('../services/settingsStore');
const { computeGst } = require('../services/gst');

const router = asyncRouter();

router.use(requireAuth);

function isThisMonth(date, now) {
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
}

router.get('/', async (req, res) => {
  const rentals = await rentalsStore.list();
  const now = new Date();
  const events = [];
  let totalCollected = 0;
  let thisMonthCollected = 0;
  const businessGstin = (await settingsStore.getBusiness()).gstin;

  rentals.forEach((r) => {
    const amount = metrics.rentalAmount(r);
    const createdAt = r.createdAt ? new Date(r.createdAt) : null;
    const customerGstin = (r.secondParty && r.secondParty.gstin) || '';

    events.push({
      id: `rental-${r.id}`,
      type: 'rental',
      date: r.createdAt || null,
      amount,
      gst: computeGst(Number(r.terms && r.terms.totalRentalCharges) || 0, customerGstin, businessGstin).total,
      customerGstin,
      mode: (r.terms && r.terms.paymentMode) || '-',
      customerName: (r.secondParty && r.secondParty.name) || '-',
      bikeRegNo: (r.bike && r.bike.registrationNo) || '-',
      serialNo: r.serialNo,
    });
    totalCollected += amount;
    if (createdAt && isThisMonth(createdAt, now)) thisMonthCollected += amount;

    const lateCharges = Number(r.actualReturn && r.actualReturn.lateCharges) || 0;
    if (lateCharges > 0) {
      const settledAt = dateUtils.parseDisplayDateTime(r.actualReturn.date, r.actualReturn.time) || createdAt;
      events.push({
        id: `late-${r.id}`,
        type: 'late-fee',
        date: settledAt ? settledAt.toISOString() : null,
        amount: lateCharges,
        gst: computeGst(lateCharges, customerGstin, businessGstin).total,
        customerGstin,
        mode: r.actualReturn.settlementMode || '-',
        customerName: (r.secondParty && r.secondParty.name) || '-',
        bikeRegNo: (r.bike && r.bike.registrationNo) || '-',
        serialNo: r.serialNo,
      });
      totalCollected += lateCharges;
      if (settledAt && isThisMonth(settledAt, now)) thisMonthCollected += lateCharges;
    }
  });

  events.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  res.json({
    events,
    summary: {
      totalCollected,
      thisMonthCollected,
      depositsHeld: metrics.computeDepositsHeld(rentals),
    },
  });
});

module.exports = router;
