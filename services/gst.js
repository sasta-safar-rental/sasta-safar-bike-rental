// Single source of truth for GST maths, shared by the tax invoice, the
// return/settlement invoice, payments and the GST set-off report.
//
// Intra-state supply (customer unregistered, or registered in the same state
// as the business) -> CGST 9% + SGST 9%. Inter-state B2B supply (customer
// GSTIN from another state) -> IGST 18%.

const dateUtils = require('./dateUtils');

const GST_RATE = 0.18;
const HOME_STATE_CODE = '07'; // Delhi

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function normalizeGstin(gstin) {
  return String(gstin || '').trim().toUpperCase();
}

function isValidGstin(gstin) {
  return GSTIN_PATTERN.test(normalizeGstin(gstin));
}

function gstStateCode(gstin) {
  const code = normalizeGstin(gstin).slice(0, 2);
  return /^\d{2}$/.test(code) ? code : null;
}

function isInterState(customerGstin, businessGstin) {
  const customerState = gstStateCode(customerGstin);
  const businessState = gstStateCode(businessGstin) || HOME_STATE_CODE;
  return !!customerState && customerState !== businessState;
}

function computeGst(taxableValue, customerGstin, businessGstin) {
  const taxable = Number(taxableValue) || 0;
  const interState = isInterState(customerGstin, businessGstin);
  const igst = interState ? round2(taxable * GST_RATE) : 0;
  const cgst = interState ? 0 : round2(taxable * GST_RATE / 2);
  const sgst = cgst;
  return { interState, cgst, sgst, igst, total: round2(cgst + sgst + igst) };
}

// Output GST a rental generates, dated by the invoice that charges it. Once
// a rental is returned, its settlement invoice (which re-bills the booked
// rent plus any extra charges) supersedes the tax invoice raised at
// check-out, so only one of the two is counted - never both.
function rentalOutputGst(rental, businessGstin) {
  const settlement = rental.actualReturn && rental.actualReturn.settlement;
  if (settlement) {
    const amount = settlement.gstTotal != null
      ? settlement.gstTotal
      : round2((settlement.cgst || 0) + (settlement.sgst || 0) + (settlement.igst || 0));
    const returnedAt = dateUtils.parseDisplayDateTime(rental.actualReturn.date, rental.actualReturn.time);
    return { amount, date: returnedAt || (rental.createdAt ? new Date(rental.createdAt) : null) };
  }
  const taxable = Number(rental.terms && rental.terms.totalRentalCharges) || 0;
  const customerGstin = rental.secondParty && rental.secondParty.gstin;
  return {
    amount: computeGst(taxable, customerGstin, businessGstin).total,
    date: rental.createdAt ? new Date(rental.createdAt) : null,
  };
}

module.exports = {
  rentalOutputGst,
  GST_RATE,
  HOME_STATE_CODE,
  round2,
  normalizeGstin,
  isValidGstin,
  gstStateCode,
  isInterState,
  computeGst,
};
