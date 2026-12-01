const dateUtils = require('./dateUtils');
const { computeGst } = require('./gst');

// Computes the full return-settlement breakdown for a rental, server-side,
// so the stored record and the generated invoice always agree with each
// other regardless of what the client displayed as a live preview.
// businessGstin decides intra-state (CGST+SGST) vs inter-state (IGST).
function computeSettlement(rental, input, businessGstin) {
  const terms = rental.terms || {};
  const bookedRent = Number(terms.totalRentalCharges) || 0;

  const expectedReturnAt = dateUtils.parseDisplayDateTime(terms.returnDate, terms.returnTime);
  const actualReturnAt = dateUtils.parseDisplayDateTime(input.date, input.time);

  // Late return charges are entered by the admin when closing the rental -
  // never computed automatically. The overdue duration is still reported so
  // the admin can see how late the vehicle came back.
  const lateReturn = Math.max(0, Number(input.lateCharges) || 0);
  let overdueLabel = '';
  if (expectedReturnAt && actualReturnAt && actualReturnAt > expectedReturnAt) {
    overdueLabel = dateUtils.formatDurationLabel(actualReturnAt - expectedReturnAt);
  }

  const startAt = dateUtils.parseDisplayDateTime(terms.startDate, terms.startTime);
  const usageMs = startAt && actualReturnAt ? Math.max(0, actualReturnAt - startAt) : 0;
  const usageLabel = usageMs ? dateUtils.formatDurationLabel(usageMs) : '';

  const damageCharges = Number(input.damageCharges) || 0;
  const fuelCharges = Number(input.fuelCharges) || 0;
  const otherCharges = Number(input.otherCharges) || 0;

  const taxableValue = bookedRent + lateReturn + damageCharges + fuelCharges + otherCharges;
  const customerGstin = rental.secondParty && rental.secondParty.gstin;
  const { cgst, sgst, igst, total: gstTotal } = computeGst(taxableValue, customerGstin, businessGstin);
  const finalInvoiceTotal = Math.round((taxableValue + gstTotal) * 100) / 100;

  const rentAlreadyPaid = bookedRent;
  const balanceDue = Math.round((finalInvoiceTotal - rentAlreadyPaid) * 100) / 100;

  const securityDeposit = Number(terms.securityDeposit) || 0;
  const adjustDuesFromDeposit = input.adjustDuesFromDeposit !== false;

  let depositRefund = securityDeposit;
  let outstandingBalance = Math.max(0, balanceDue);
  if (adjustDuesFromDeposit && balanceDue > 0) {
    depositRefund = Math.max(0, securityDeposit - balanceDue);
    outstandingBalance = Math.max(0, balanceDue - securityDeposit);
  }

  return {
    bookedRent,
    usageLabel,
    lateReturn,
    overdueLabel,
    damageCharges,
    fuelCharges,
    otherCharges,
    taxableValue: Math.round(taxableValue * 100) / 100,
    cgst,
    sgst,
    igst,
    gstTotal,
    finalInvoiceTotal,
    rentAlreadyPaid,
    balanceDue,
    securityDeposit,
    adjustDuesFromDeposit,
    depositRefund: Math.round(depositRefund * 100) / 100,
    outstandingBalance: Math.round(outstandingBalance * 100) / 100,
  };
}

module.exports = { computeSettlement };
