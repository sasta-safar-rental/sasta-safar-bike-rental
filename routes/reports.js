const rentalsStore = require('../services/rentalsStore');
const expensesStore = require('../services/expensesStore');
const settingsStore = require('../services/settingsStore');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');
const { rentalOutputGst, round2 } = require('../services/gst');
const { localIsoDate } = require('../services/dashboardMetrics');

const router = asyncRouter();

router.use(requireAuth);

function rentalAmount(r) {
  return (r.terms && (r.terms.totalAmount || r.terms.totalAmountReceived)) || 0;
}

router.get('/summary', async (req, res) => {
  const period = req.query.period === 'monthly' ? 'monthly' : 'daily';
  const rentals = await rentalsStore.list();

  const groups = {};
  const vehicleCounts = {};
  let totalRevenue = 0;

  rentals.forEach((r) => {
    const created = new Date(r.createdAt);
    const key = period === 'monthly'
      ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}`
      : localIsoDate(created);

    const amount = rentalAmount(r);
    groups[key] = (groups[key] || 0) + amount;
    totalRevenue += amount;

    const label = (r.bike && r.bike.registrationNo) || 'Unknown';
    vehicleCounts[label] = (vehicleCounts[label] || 0) + 1;
  });

  const series = Object.entries(groups)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, amount]) => ({ date, amount }));

  const topVehicles = Object.entries(vehicleCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([registrationNo, count]) => ({ registrationNo, count }));

  res.json({
    period,
    totalRentals: rentals.length,
    totalRevenue,
    series,
    topVehicles,
  });
});

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Monthly GST set-off: output GST (on rentals) less input GST (on GST bills
// in Expenses). Unused input credit carries forward to the next month; any
// net liability is reduced by "GST Payment" entries made in that month.
router.get('/gst', async (req, res) => {
  const businessGstin = (await settingsStore.getBusiness()).gstin;
  const [rentals, expenses] = await Promise.all([rentalsStore.list(), expensesStore.list()]);
  const months = {};
  const bucket = (key) => {
    if (!months[key]) months[key] = { month: key, outputGst: 0, inputGst: 0, gstPaid: 0 };
    return months[key];
  };

  rentals.forEach((r) => {
    const { amount, date } = rentalOutputGst(r, businessGstin);
    if (amount && date) bucket(monthKey(date)).outputGst += amount;
  });

  expenses.forEach((e) => {
    if (!e.date) return;
    const key = String(e.date).slice(0, 7); // "YYYY-MM-DD" -> "YYYY-MM"
    if (Number(e.gstAmount)) bucket(key).inputGst += Number(e.gstAmount);
    if (e.category === 'GST Payment') bucket(key).gstPaid += Number(e.amount) || 0;
  });

  let creditCarried = 0;
  const rows = Object.values(months)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => {
      const creditBroughtForward = creditCarried;
      const net = m.outputGst - m.inputGst - creditBroughtForward;
      const netPayable = Math.max(0, net);
      creditCarried = Math.max(0, -net);
      return {
        month: m.month,
        outputGst: round2(m.outputGst),
        inputGst: round2(m.inputGst),
        creditBroughtForward: round2(creditBroughtForward),
        netPayable: round2(netPayable),
        creditCarriedForward: round2(creditCarried),
        gstPaid: round2(m.gstPaid),
        balance: round2(netPayable - m.gstPaid),
      };
    });

  const sum = (field) => round2(rows.reduce((s, r) => s + r[field], 0));
  res.json({
    rows,
    totals: {
      outputGst: sum('outputGst'),
      inputGst: sum('inputGst'),
      netPayable: sum('netPayable'),
      gstPaid: sum('gstPaid'),
      balance: sum('balance'),
      creditCarriedForward: round2(creditCarried),
    },
  });
});

module.exports = router;
