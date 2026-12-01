// Server-side checks for the money, dates and readings on a rental and its
// return. The browser's own checks are a convenience only - nothing it sends
// is trusted, and rental totals are always recalculated here.

const dateUtils = require('./dateUtils');
const { round2 } = require('./gst');

const MAX_AMOUNT = 10000000; // Rs. 1 crore - anything above is a typing error
const MAX_ODOMETER = 10000000;
const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Other'];

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

// A number (or numeric string) from 0 to max; null for anything else.
function toNumber(value, max) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

// Blank means 0; returns null if the value is present but not a valid amount.
function optionalAmount(value) {
  if (isBlank(value)) return 0;
  const n = toNumber(value, MAX_AMOUNT);
  return n === null ? null : round2(n);
}

// Blank means "not recorded" (null); returns undefined if invalid.
function optionalOdometer(value) {
  if (isBlank(value)) return null;
  const n = toNumber(value, MAX_ODOMETER);
  return n !== null && Number.isInteger(n) ? n : undefined;
}

// Calendar days between two dates, at least 1. Matches the New Rental form.
function rentalDays(startAt, returnAt) {
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.max(1, Math.round((day(returnAt) - day(startAt)) / 86400000));
}

// Returns { error } or { terms, odometerReading }. The returned terms carry
// server-calculated duration and totals.
function validateRentalInput(terms, bike) {
  const startAt = dateUtils.parseStrictDateTime(terms.startDate, terms.startTime);
  const returnAt = dateUtils.parseStrictDateTime(terms.returnDate, terms.returnTime);
  if (!startAt) return { error: 'Enter a valid rental start date and time.' };
  if (!returnAt) return { error: 'Enter a valid expected return date and time.' };
  if (returnAt < startAt) return { error: 'Expected return cannot be before the rental start.' };

  const rate = optionalAmount(terms.rentalChargesPerDay);
  if (!rate) return { error: 'Rental charges per day must be an amount greater than 0.' };
  const securityDeposit = optionalAmount(terms.securityDeposit);
  if (securityDeposit === null) return { error: 'Security deposit must be a valid amount (0 or more).' };

  const paymentMode = terms.paymentMode || 'Cash';
  if (!PAYMENT_MODES.includes(paymentMode)) return { error: 'Select a valid payment mode.' };

  const odometerReading = optionalOdometer(bike.odometerReading);
  if (odometerReading === undefined) return { error: 'Odometer reading must be a whole number (0 or more).' };

  const days = rentalDays(startAt, returnAt);
  const totalRentalCharges = round2(rate * days);
  const checked = {
    ...terms,
    duration: `${days} day${days > 1 ? 's' : ''}`,
    rentalChargesPerDay: rate,
    totalRentalCharges,
    securityDeposit,
    totalAmount: round2(totalRentalCharges + securityDeposit),
    paymentMode,
  };
  delete checked.totalAmountReceived; // legacy field, never accepted from the client

  return { terms: checked, odometerReading };
}

// Returns { error } or { values } for a return, checked against its rental.
function validateReturnInput(rental, body) {
  const returnedAt = dateUtils.parseStrictDateTime(body.date, body.time);
  if (!returnedAt) return { error: 'Enter a valid actual return date and time.' };
  const terms = rental.terms || {};
  const startAt = dateUtils.parseDisplayDateTime(terms.startDate, terms.startTime);
  if (startAt && returnedAt < startAt) return { error: 'Actual return cannot be before the rental start.' };

  const values = {};
  const charges = {
    lateCharges: 'Late return charges',
    damageCharges: 'Damage charges',
    fuelCharges: 'Fuel charges',
    otherCharges: 'Other charges',
  };
  for (const [key, label] of Object.entries(charges)) {
    values[key] = optionalAmount(body[key]);
    if (values[key] === null) return { error: `${label} must be a valid amount (0 or more).` };
  }

  values.odometerReading = optionalOdometer(body.odometerReading);
  if (values.odometerReading === undefined) return { error: 'Odometer reading must be a whole number (0 or more).' };
  const odometerOut = Number(rental.bike && rental.bike.odometerReading) || 0;
  if (values.odometerReading !== null && values.odometerReading < odometerOut) {
    return { error: `Odometer at return cannot be less than at pickup (${odometerOut} km).` };
  }

  values.settlementMode = body.settlementMode || 'Cash';
  if (!PAYMENT_MODES.includes(values.settlementMode)) return { error: 'Select a valid settlement mode.' };

  return { values };
}

module.exports = { validateRentalInput, validateReturnInput };
