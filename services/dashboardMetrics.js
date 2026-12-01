const dateUtils = require('./dateUtils');

// Local calendar date as "YYYY-MM-DD" - deliberately NOT toISOString(), which
// converts to UTC and can shift the date by a day in any timezone ahead of
// UTC (e.g. IST), breaking "today" bucketing right around midnight.
function localIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function rentalAmount(r) {
  return (r.terms && (r.terms.totalAmount || r.terms.totalAmountReceived)) || 0;
}

function rentalStatus(r) {
  return r.status || 'active';
}

const NOT_OVERDUE = { isOverdue: false, overdueMs: 0, overdueLabel: '' };

// Compares "now" against a still-active rental's expected return date/time.
// Legacy rentals (pre-dating the current terms schema) don't have a
// returnDate/returnTime at all, so they're treated as never overdue.
function computeOverdue(rental) {
  if (rentalStatus(rental) !== 'active') return NOT_OVERDUE;
  if (!rental.terms || !rental.terms.returnDate || !rental.terms.returnTime) return NOT_OVERDUE;

  const dueAt = dateUtils.parseDisplayDateTime(rental.terms.returnDate, rental.terms.returnTime);
  if (!dueAt) return NOT_OVERDUE;

  const overdueMs = Date.now() - dueAt.getTime();
  if (overdueMs <= 0) return NOT_OVERDUE;

  return {
    isOverdue: true,
    overdueMs,
    overdueLabel: dateUtils.formatDurationLabel(overdueMs),
  };
}

// Last 14 calendar days of collection, plus this-month-to-date vs last full
// calendar month (a documented simplification rather than a day-aligned comparison).
function computeCollectionSeries(rentals) {
  const now = new Date();
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    days.push(localIsoDate(d));
  }
  const byDay = {};
  days.forEach((d) => { byDay[d] = 0; });

  const curYear = now.getFullYear();
  const curMonth = now.getMonth();
  const lastMonthDate = new Date(curYear, curMonth - 1, 1);
  const lastYear = lastMonthDate.getFullYear();
  const lastMonth = lastMonthDate.getMonth();

  let thisMonthTotal = 0;
  let lastMonthTotal = 0;

  rentals.forEach((r) => {
    if (!r.createdAt) return;
    const created = new Date(r.createdAt);
    const key = localIsoDate(created);
    const amount = rentalAmount(r);

    if (Object.prototype.hasOwnProperty.call(byDay, key)) byDay[key] += amount;
    if (created.getFullYear() === curYear && created.getMonth() === curMonth) thisMonthTotal += amount;
    if (created.getFullYear() === lastYear && created.getMonth() === lastMonth) lastMonthTotal += amount;
  });

  const series = days.map((date) => ({ date, amount: byDay[date] }));

  let vsLastMonthPct;
  if (lastMonthTotal > 0) {
    vsLastMonthPct = Math.round(((thisMonthTotal - lastMonthTotal) / lastMonthTotal) * 100);
  } else {
    vsLastMonthPct = thisMonthTotal > 0 ? 100 : 0;
  }

  return { series, thisMonth: thisMonthTotal, vsLastMonthPct };
}

function computeDepositsHeld(rentals) {
  return rentals
    .filter((r) => rentalStatus(r) !== 'returned')
    .reduce((sum, r) => sum + (Number(r.terms && r.terms.securityDeposit) || 0), 0);
}

function computeCustomers(rentals) {
  const byMobile = new Map();
  rentals.forEach((r) => {
    const mobile = r.secondParty && r.secondParty.mobile;
    if (!mobile) return;
    if (!byMobile.has(mobile)) {
      byMobile.set(mobile, {
        mobile,
        name: r.secondParty.name,
        address: r.secondParty.address,
        rentalCount: 0,
        lastRentalDate: r.terms && r.terms.startDate,
      });
    }
    byMobile.get(mobile).rentalCount += 1;
  });
  return Array.from(byMobile.values());
}

function computeFleetUtilizationPct(activeCount, totalVehicles) {
  if (!totalVehicles) return 0;
  return Math.min(100, Math.round((activeCount / totalVehicles) * 100));
}

const DOC_ALERT_DAYS = 30;

// Whole calendar days from today (local) to a "YYYY-MM-DD" date; negative
// once the date has passed. Compared as UTC midnights so DST can't skew it.
function daysUntil(isoDate, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!m) return null;
  const target = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

// Vehicle documents tracked for expiry alerts.
const EXPIRY_DOCS = [
  { doc: 'PUCC', field: 'pucValidTill' },
  { doc: 'Insurance', field: 'insuranceValidTill' },
];

// Vehicles with at least one document (PUCC / Insurance) expiring in less
// than DOC_ALERT_DAYS days or already expired, soonest first. Each vehicle
// appears once, listing every document that needs attention, with the
// details shown in the admin popup.
function computeDocExpiryAlerts(vehicles, rentals, now = new Date()) {
  const renterByVehicleId = new Map();
  rentals
    .filter((r) => rentalStatus(r) === 'active' && r.bike && r.bike.vehicleId)
    .forEach((r) => renterByVehicleId.set(r.bike.vehicleId, r));

  return vehicles
    .map((v) => {
      const docs = EXPIRY_DOCS
        .map(({ doc, field }) => ({ doc, validTill: v[field], daysLeft: daysUntil(v[field], now) }))
        .filter((d) => d.daysLeft !== null && d.daysLeft < DOC_ALERT_DAYS)
        .map((d) => ({ ...d, expired: d.daysLeft < 0 }));
      return { v, docs };
    })
    .filter(({ docs }) => docs.length)
    .map(({ v, docs }) => ({ v, docs, soonest: Math.min(...docs.map((d) => d.daysLeft)) }))
    .sort((a, b) => a.soonest - b.soonest)
    .map(({ v, docs, soonest }) => {
      const renter = renterByVehicleId.get(v.id);
      return {
        vehicleId: v.id,
        registrationNo: v.registrationNo,
        makeModel: v.makeModel,
        type: v.type,
        colour: v.colour,
        fuel: v.fuel,
        year: v.year,
        status: v.status,
        chassisNo: v.chassisNo,
        engineNo: v.engineNo,
        pucValidTill: v.pucValidTill,
        insuranceValidTill: v.insuranceValidTill,
        docs,
        anyExpired: soonest < 0,
        renter: renter ? {
          name: renter.secondParty && renter.secondParty.name,
          mobile: renter.secondParty && renter.secondParty.mobile,
          returnDate: renter.terms && renter.terms.returnDate,
        } : null,
      };
    });
}

module.exports = {
  localIsoDate,
  DOC_ALERT_DAYS,
  computeDocExpiryAlerts,
  rentalAmount,
  rentalStatus,
  computeOverdue,
  computeCollectionSeries,
  computeDepositsHeld,
  computeCustomers,
  computeFleetUtilizationPct,
};
