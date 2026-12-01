const fs = require('fs');
const path = require('path');

const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');
const store = require('../services/rentalsStore');
const vehiclesStore = require('../services/vehiclesStore');
const metrics = require('../services/dashboardMetrics');
const settingsStore = require('../services/settingsStore');
const customersStore = require('../services/customersStore');
const { isInterState } = require('../services/gst');

const router = asyncRouter();

router.use(requireAuth);

const { rentalAmount, rentalStatus } = metrics;

function todayDDMMYYYY() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

router.get('/rentals', async (req, res) => {
  const businessGstin = (await settingsStore.getBusiness()).gstin;
  const rentals = (await store.list()).map((r) => {
    const overdue = metrics.computeOverdue(r);
    return {
      id: r.id,
      serialNo: r.serialNo,
      createdAt: r.createdAt,
      customerName: r.secondParty && r.secondParty.name,
      mobile: r.secondParty && r.secondParty.mobile,
      bikeRegNo: r.bike && r.bike.registrationNo,
      bikeMakeModel: r.bike && r.bike.makeModel,
      bikeType: r.bike && r.bike.type,
      bikeColour: r.bike && r.bike.colour,
      bikeOdometerOut: r.bike && r.bike.odometerReading,
      vehicleId: r.bike && r.bike.vehicleId,
      startDate: r.terms && r.terms.startDate,
      startTime: r.terms && r.terms.startTime,
      returnDate: r.terms && r.terms.returnDate,
      returnTime: r.terms && r.terms.returnTime,
      rentalChargesPerDay: r.terms && r.terms.rentalChargesPerDay,
      totalRentalCharges: r.terms && r.terms.totalRentalCharges,
      securityDeposit: r.terms && r.terms.securityDeposit,
      gstInterState: isInterState(r.secondParty && r.secondParty.gstin, businessGstin),
      totalAmount: rentalAmount(r),
      status: rentalStatus(r),
      isOverdue: overdue.isOverdue,
      overdueLabel: overdue.overdueLabel,
      actualReturnDate: r.actualReturn && r.actualReturn.date,
      actualReturnTime: r.actualReturn && r.actualReturn.time,
      finalInvoiceTotal: r.actualReturn && r.actualReturn.settlement && r.actualReturn.settlement.finalInvoiceTotal,
    };
  });
  res.json({ rentals });
});

router.get('/rentals/:id/pdf', async (req, res) => {
  const record = await store.getById(req.params.id);
  if (!record || !record.pdfPath || !fs.existsSync(record.pdfPath)) {
    return res.status(404).send('Contract not found');
  }
  res.sendFile(path.resolve(record.pdfPath));
});

router.get('/dashboard-stats', async (req, res) => {
  const [vehicles, rentals] = await Promise.all([vehiclesStore.list(), store.list()]);
  const today = todayDDMMYYYY();
  const todayIso = metrics.localIsoDate(new Date());

  const vehicleStatusCounts = { Available: 0, Rented: 0, Maintenance: 0, 'Not Available': 0 };
  vehicles.forEach((v) => {
    vehicleStatusCounts[v.status] = (vehicleStatusCounts[v.status] || 0) + 1;
  });

  const activeRentals = rentals.filter((r) => rentalStatus(r) === 'active');

  const overdueRentals = activeRentals
    .map((r) => ({ rental: r, overdue: metrics.computeOverdue(r) }))
    .filter((x) => x.overdue.isOverdue)
    .map((x) => ({
      id: x.rental.id,
      bikeRegNo: x.rental.bike && x.rental.bike.registrationNo,
      customerName: x.rental.secondParty && x.rental.secondParty.name,
      overdueLabel: x.overdue.overdueLabel,
    }));
  const overdueIds = new Set(overdueRentals.map((r) => r.id));

  const todaysReturns = activeRentals
    .filter((r) => r.terms && r.terms.returnDate === today)
    .map((r) => {
      const overdue = metrics.computeOverdue(r);
      return {
        id: r.id,
        bikeRegNo: r.bike && r.bike.registrationNo,
        bikeModel: r.bike && r.bike.makeModel,
        customerName: r.secondParty && r.secondParty.name,
        returnTime: r.terms && r.terms.returnTime,
        isOverdue: overdue.isOverdue,
        overdueLabel: overdue.overdueLabel,
      };
    });

  const todayCollection = rentals
    .filter((r) => r.createdAt && metrics.localIsoDate(new Date(r.createdAt)) === todayIso)
    .reduce((sum, r) => sum + rentalAmount(r), 0);

  const recentRentals = rentals.slice(0, 5).map((r) => {
    const status = rentalStatus(r);
    let displayStatus = 'active';
    if (status === 'returned') displayStatus = 'returned';
    else if (overdueIds.has(r.id)) displayStatus = 'overdue';
    else if (r.terms && r.terms.returnDate === today) displayStatus = 'due-today';

    return {
      id: r.id,
      serialNo: r.serialNo,
      customerName: r.secondParty && r.secondParty.name,
      bikeRegNo: r.bike && r.bike.registrationNo,
      startDate: r.terms && r.terms.startDate,
      startTime: r.terms && r.terms.startTime,
      totalAmount: rentalAmount(r),
      status,
      displayStatus,
    };
  });

  const collection = metrics.computeCollectionSeries(rentals);
  const depositsHeld = metrics.computeDepositsHeld(rentals);
  const customersCount = metrics.computeCustomers(rentals).length;
  const fleetUtilizationPct = metrics.computeFleetUtilizationPct(activeRentals.length, vehicles.length);

  const dueTodayNotOverdue = todaysReturns.filter((r) => !r.isOverdue);
  // PUCC / Insurance expiring within DOC_ALERT_DAYS (or already expired).
  const docAlerts = metrics.computeDocExpiryAlerts(vehicles, rentals);
  const docNotifications = [];
  docAlerts.forEach((a) => a.docs.forEach((d) => {
    const days = Math.abs(d.daysLeft);
    docNotifications.push({
      id: `doc-${d.doc}-${a.vehicleId}`,
      severity: d.expired ? 'danger' : 'warn',
      message: d.expired
        ? `${d.doc} expired for ${a.registrationNo} (${a.makeModel}) ${days} day${days === 1 ? '' : 's'} ago.`
        : `${d.doc} for ${a.registrationNo} (${a.makeModel}) expires ${d.daysLeft === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}.`,
      link: `/vehicles.html?edit=${a.vehicleId}`,
    });
  }));
  const notifications = [
    ...overdueRentals.map((r) => ({
      id: `overdue-${r.id}`,
      severity: 'danger',
      message: `Rental overdue: ${r.bikeRegNo || 'Vehicle'} (${r.customerName || 'Customer'}) - overdue ${r.overdueLabel}. Add late charges, if any, when closing the rental.`,
      link: '/active-rentals.html',
    })),
    ...dueTodayNotOverdue.map((r) => ({
      id: `due-${r.id}`,
      severity: 'warn',
      message: `Return due today: ${r.bikeRegNo || 'Vehicle'} (${r.customerName || 'Customer'}) at ${r.returnTime || '-'}.`,
      link: '/active-rentals.html',
    })),
    ...docNotifications,
  ];

  res.json({
    totalVehicles: vehicles.length,
    available: vehicleStatusCounts.Available,
    activeRentals: activeRentals.length,
    todayReturnsCount: todaysReturns.length,
    todayCollection,
    vehicleStatusCounts,
    todaysReturns,
    recentRentals,
    overdueRentals,
    collection,
    depositsHeld,
    customersCount,
    fleetUtilizationPct,
    notifications,
    docAlerts,
    docAlertDays: metrics.DOC_ALERT_DAYS,
  });
});

router.get('/customers', async (req, res) => {
  res.json({ customers: metrics.computeCustomers(await store.list()) });
});

router.get('/customers/:mobile', async (req, res) => {
  const mobile = req.params.mobile;
  const rentals = await store.listByMobile(mobile);
  if (!rentals.length) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const latest = rentals[0];
  const customer = await customersStore.get(mobile);
  const hasPhoto = !!(await customerPhotoPath(mobile, rentals));
  const profile = {
    mobile,
    name: latest.secondParty.name,
    guardianName: latest.secondParty.guardianName,
    address: latest.secondParty.address,
    idNo: latest.secondParty.idNo,
    dlNo: latest.secondParty.dlNo,
    licenceValidTill: latest.secondParty.licenceValidTill,
    rentalCount: rentals.length,
    // ?v= busts the browser cache after the photo is replaced.
    photoUrl: hasPhoto
      ? `/api/admin/customers/${encodeURIComponent(mobile)}/photo?v=${encodeURIComponent((customer && customer.photoUpdatedAt) || latest.id)}`
      : null,
    canUploadPhoto: customersStore.isValidMobile(mobile),
  };

  const rentalList = rentals.map((r) => ({
    id: r.id,
    serialNo: r.serialNo,
    createdAt: r.createdAt,
    bikeRegNo: r.bike && r.bike.registrationNo,
    bikeMakeModel: r.bike && r.bike.makeModel,
    startDate: r.terms && r.terms.startDate,
    returnDate: r.terms && r.terms.returnDate,
    totalAmount: rentalAmount(r),
    status: rentalStatus(r),
    agreementUrl: r.pdfPath ? `/api/admin/rentals/${r.id}/pdf` : null,
    proformaUrl: r.proformaPdfPath ? `/api/rentals/${r.id}/proforma-pdf` : null,
    returnInvoiceUrl: r.returnPdfPath ? `/api/rentals/${r.id}/return-pdf` : null,
    documents: (r.documents || []).map((d) => ({
      id: d.id,
      fileName: d.fileName,
      mimeType: d.mimeType,
      uploadedAt: d.uploadedAt,
      url: `/api/rentals/${r.id}/documents/${d.id}`,
    })),
  }));

  res.json({ profile, rentals: rentalList });
});

// The customer's stored photo; for customers whose rentals pre-date the
// customer photo store, fall back to the newest rental's captured photo.
async function customerPhotoPath(mobile, rentals) {
  const stored = await customersStore.getPhotoPath(mobile);
  if (stored) return stored;
  const list = rentals || (await store.listByMobile(mobile));
  const withPhoto = list.find((r) => r.customerPhotoPath && fs.existsSync(r.customerPhotoPath));
  return withPhoto ? withPhoto.customerPhotoPath : null;
}

router.get('/customers/:mobile/photo', async (req, res) => {
  const photoPath = await customerPhotoPath(req.params.mobile);
  if (!photoPath) return res.status(404).send('Photo not found');
  res.sendFile(path.resolve(photoPath));
});

router.post('/customers/:mobile/photo', async (req, res) => {
  const mobile = req.params.mobile;
  if (!(await store.listByMobile(mobile)).length) {
    return res.status(404).json({ error: 'Customer not found' });
  }
  const saved = await customersStore.setPhoto(mobile, req.body && req.body.dataUrl);
  if (!saved) {
    return res.status(400).json({ error: 'Please upload a JPG or PNG photo.' });
  }
  res.json({
    ok: true,
    photoUrl: `/api/admin/customers/${encodeURIComponent(mobile)}/photo?v=${encodeURIComponent(saved.photoUpdatedAt)}`,
  });
});

module.exports = router;
