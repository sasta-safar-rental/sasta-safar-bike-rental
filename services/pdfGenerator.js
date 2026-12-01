const PDFDocument = require('pdfkit');
const fs = require('fs');
const settingsStore = require('./settingsStore');
const { numberToWordsIndian } = require('./numberToWords');
const dateUtils = require('./dateUtils');
const { computeGst } = require('./gst');

// ---------- Shared page geometry & palette ----------
// One set of constants/helpers for all three documents (rental agreement,
// tax invoice, return/settlement invoice) so they are actually the same
// visual system, not three hand-tuned look-alikes.

const PAGE_WIDTH = 595.28; // A4 points
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const GAP = 14;
const COL_WIDTH = (CONTENT_WIDTH - GAP) / 2;
const LEFT_X = MARGIN;
const RIGHT_X = MARGIN + COL_WIDTH + GAP;
const BAR_H = 18;

const INK = '#000000';
const SOFT = '#333333';
const MUTED = '#555555';
const BORDER = '#000000';
const ZEBRA = '#f2f2f2';
const GOLD = '#d99a06';
const GREEN = '#1e7e34';
const DANGER = '#c62828';
const HIGHLIGHT_FILL = '#fdf3dc';

const GST_STATE_CODES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur',
  15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand',
  21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra & Nagar Haveli and Daman & Diu',
  27: 'Maharashtra', 29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu',
  34: 'Puducherry', 35: 'Andaman & Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh',
};

function placeOfSupplyFromGstin(gstin) {
  const code = String(gstin || '').slice(0, 2);
  const name = GST_STATE_CODES[code] || GST_STATE_CODES[String(Number(code))] || 'Delhi';
  return `${name} (${code || '07'})`;
}

// B2B: the registered customer's state; B2C: the business's own state.
function placeOfSupplyFor(rental, business) {
  const customerGstin = rental.secondParty && rental.secondParty.gstin;
  return placeOfSupplyFromGstin(customerGstin || business.gstin);
}

const JURISDICTION = 'Delhi';
const JURISDICTION_TEXT = `JURISDICTION: Any dispute arising out of this document will be subject to ${JURISDICTION.toUpperCase()} jurisdiction only.`;

// Party GST details captured on the rental form (B2B). Returns null for an
// unregistered (B2C) customer. Older records may only carry a GSTIN, in
// which case the customer's own name/address stand in for the party.
function gstPartyOf(sp) {
  if (!sp || !sp.gstin) return null;
  return {
    name: sp.gstPartyName || sp.name || '-',
    address: sp.gstPartyAddress || sp.address || '-',
    gstin: sp.gstin,
  };
}

// Invoices group payment modes into the two ledgers the business tracks.
function cashOrBank(paymentMode) {
  if (!paymentMode || paymentMode === 'Cash') return 'Cash';
  if (paymentMode === 'UPI' || paymentMode === 'Bank Transfer') return 'Bank';
  return paymentMode;
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// "16/09/2026" -> "16 Sept 2026"
function prettyDate(ddmmyyyy) {
  if (!ddmmyyyy) return '-';
  const [d, m, y] = ddmmyyyy.split('/');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
  const mi = Number(m) - 1;
  return `${Number(d)} ${months[mi] || m} ${y}`;
}

function formatGeneratedLabel(date) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
  const h = date.getHours();
  return `${String(date.getDate()).padStart(2, '0')} ${months[date.getMonth()]} ${date.getFullYear()}, `
    + `${h % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function maskAadhaar(idNo) {
  const digits = String(idNo || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `XXXX XXXX ${digits.slice(-4)}`;
}

function drawStar(doc, cx, cy, outerR, innerR) {
  const points = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  doc.polygon(...points).fill(INK);
}

// Simple hand-drawn side-view motorcycle silhouette, fitted into (x, y, w, h).
function drawBike(doc, x, y, w, h) {
  doc.save();
  doc.lineWidth(Math.max(0.8, h * 0.02)).strokeColor(INK).fillColor(INK);

  const wheelR = h * 0.34;
  const cy = y + h * 0.66;
  const rearCx = x + w * 0.24;
  const frontCx = x + w * 0.82;

  doc.circle(rearCx, cy, wheelR).stroke();
  doc.circle(frontCx, cy, wheelR).stroke();
  doc.circle(rearCx, cy, wheelR * 0.16).fill();
  doc.circle(frontCx, cy, wheelR * 0.16).fill();

  const seatX = x + w * 0.40, seatY = y + h * 0.32;
  const tankX = x + w * 0.55, tankY = y + h * 0.24;
  const forkX = x + w * 0.68, forkY = y + h * 0.22;
  const midX = x + w * 0.47, midY = y + h * 0.52;

  doc.moveTo(rearCx, cy).lineTo(seatX, seatY).lineTo(tankX, tankY).lineTo(forkX, forkY).lineTo(frontCx, cy).stroke();
  doc.moveTo(midX, midY).lineTo(rearCx, cy).stroke();
  doc.moveTo(midX, midY).lineTo(tankX, tankY).stroke();
  doc.moveTo(midX, midY).lineTo(frontCx - wheelR * 0.5, cy - wheelR * 0.4).stroke();
  doc.moveTo(seatX - w * 0.02, seatY + h * 0.02).lineTo(seatX + w * 0.12, seatY - h * 0.03).stroke();
  doc.moveTo(forkX, forkY).lineTo(forkX + w * 0.06, forkY - h * 0.12).stroke();
  doc.circle(forkX + w * 0.005, forkY - h * 0.01, Math.max(1, w * 0.02)).fill();

  doc.restore();
}

// Passport-photo-sized box (35mm x 45mm) holding the customer's captured
// photo. Falls back to a dashed paste-here placeholder for older rentals
// that were created before photo capture existed.
function drawCustomerPhoto(doc, x, y, w, h, photoPath) {
  const photoW = Math.min(w, 48);
  const photoH = Math.min(h, photoW / 0.76);
  const boxX = x + (w - photoW) / 2;

  doc.save();
  if (photoPath && fs.existsSync(photoPath)) {
    doc.save();
    doc.rect(boxX, y, photoW, photoH).clip();
    doc.image(photoPath, boxX, y, { cover: [photoW, photoH], align: 'center', valign: 'center' });
    doc.restore();
    doc.lineWidth(0.8).strokeColor(BORDER).rect(boxX, y, photoW, photoH).stroke();
  } else {
    doc.lineWidth(0.8).strokeColor(MUTED).dash(3, { space: 2 });
    doc.rect(boxX, y, photoW, photoH).stroke();
    doc.undash();
    doc.font('Helvetica').fontSize(5.5).fillColor(MUTED)
      .text('PASSPORT SIZE PHOTO', boxX + 3, y + photoH / 2 - 10, { width: photoW - 6, align: 'center' });
  }
  doc.restore();
}

function barHeader(doc, x, y, w, title) {
  doc.rect(x, y, w, BAR_H).fill(INK);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5)
    .text(title, x + 6, y + 4.5, { width: w - 12, characterSpacing: 0.2 });
  doc.fillColor(INK);
}

// Letterhead: bike icon + business name/tagline/parent (left), contact block
// (right), divider rule. Shared by all three documents. Returns the y just
// below the divider.
function drawDocHeader(doc, business) {
  const y = MARGIN;
  drawBike(doc, MARGIN, y + 2, 34, 22);
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text(business.name, MARGIN + 42, y, { width: 260 });
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GOLD)
    .text(business.tagline || '', MARGIN + 42, y + 20, { width: 260, characterSpacing: 0.3 });
  doc.font('Helvetica').fontSize(8).fillColor(MUTED)
    .text(`A unit of ${business.parent}`, MARGIN + 42, y + 32, { width: 260 });

  const rX = PAGE_WIDTH - MARGIN - 220;
  doc.font('Helvetica').fontSize(8).fillColor(MUTED)
    .text(business.address, rX, y, { width: 220, align: 'right' });
  doc.text(`Ph: +91 ${business.phone} | ${business.email}`, rX, y + 22, { width: 220, align: 'right' });
  doc.font('Helvetica-Bold').fillColor(INK)
    .text(`GSTIN: ${business.gstin}`, rX, y + 33, { width: 220, align: 'right' });

  doc.fillColor(INK);
  const dividerY = y + 55;
  doc.moveTo(MARGIN, dividerY).lineTo(PAGE_WIDTH - MARGIN, dividerY).lineWidth(1).strokeColor(BORDER).stroke();
  return dividerY + 14;
}

// Big bold title + bordered badge top-right (e.g. "ORIGINAL FOR RECIPIENT").
// Returns the y below the title row.
function drawDocTitle(doc, y, titleText, badgeText) {
  const titleW = CONTENT_WIDTH - 160;
  // Shrink long titles (e.g. "MOTOR VEHICLE RENTAL AGREEMENT") to stay on one line.
  let size = 19;
  doc.font('Helvetica-Bold').fontSize(size);
  while (size > 14 && doc.widthOfString(titleText) > titleW) {
    size -= 0.5;
    doc.fontSize(size);
  }
  const titleH = doc.heightOfString(titleText, { width: titleW });
  doc.fillColor(INK).text(titleText, MARGIN, y, { width: titleW });
  if (badgeText) {
    const badgeW = 150, badgeH = 20;
    doc.lineWidth(1).rect(PAGE_WIDTH - MARGIN - badgeW, y + 2, badgeW, badgeH).stroke(BORDER);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(INK)
      .text(badgeText, PAGE_WIDTH - MARGIN - badgeW, y + 8, { width: badgeW, align: 'center' });
  }
  return y + Math.max(titleH, 20) + 16;
}

// N-column bordered info strip - small gray label over a bold value.
// `cells` is an array of [label, value]. Returns the y below the strip.
function drawInfoStrip(doc, y, cells) {
  const infoH = 36;
  const infoColW = CONTENT_WIDTH / cells.length;
  doc.lineWidth(1).rect(MARGIN, y, CONTENT_WIDTH, infoH).stroke(BORDER);
  cells.forEach((_, i) => { if (i) doc.moveTo(MARGIN + infoColW * i, y).lineTo(MARGIN + infoColW * i, y + infoH).stroke(BORDER); });
  cells.forEach(([label, val], i) => {
    const cx = MARGIN + infoColW * i + 8;
    doc.font('Helvetica').fontSize(6.5).fillColor(MUTED).text(label, cx, y + 7, { width: infoColW - 16 });
    doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(val, cx, y + 18, { width: infoColW - 16 });
  });
  return y + infoH + 12;
}

// Small gray metadata line pinned near the bottom of the page.
function drawFooterMeta(doc, leftText, rightText) {
  const footY = PAGE_HEIGHT - MARGIN - 10;
  doc.font('Helvetica').fontSize(6.5).fillColor(MUTED)
    .text(leftText, MARGIN, footY, { width: CONTENT_WIDTH / 2 });
  doc.text(rightText, MARGIN + CONTENT_WIDTH / 2, footY, { width: CONTENT_WIDTH / 2, align: 'right' });
}

// ---------- Bordered label:value box (customer/vehicle/rental detail panels) ----------

function measureFieldBox(doc, rows, w, iconWidth = 0) {
  const contentW = w - iconWidth;
  const labelW = Math.round(contentW * 0.42);
  const valueW = contentW - labelW - 8;
  doc.font('Helvetica').fontSize(7.5);
  const heights = rows.map(([, val]) => Math.max(12, doc.heightOfString(String(val || '-'), { width: valueW }) + 4));
  return BAR_H + heights.reduce((a, b) => a + b, 0) + 2;
}

function drawFieldBox(doc, x, y, w, title, rows, knownHeight, iconWidth = 0, drawIcon = drawBike) {
  const contentW = w - iconWidth;
  const labelW = Math.round(contentW * 0.42);
  const valueW = contentW - labelW - 8;
  doc.font('Helvetica').fontSize(7.5);
  const heights = rows.map(([, val]) => Math.max(12, doc.heightOfString(String(val || '-'), { width: valueW }) + 4));
  const totalH = knownHeight || (BAR_H + heights.reduce((a, b) => a + b, 0) + 2);

  doc.lineWidth(1).rect(x, y, w, totalH).stroke(BORDER);
  barHeader(doc, x, y, w, title);

  let cy = y + BAR_H;
  rows.forEach(([label, val], i) => {
    const rh = heights[i];
    if (i % 2 === 1) doc.rect(x + 0.6, cy, contentW - 1.2, rh).fill(ZEBRA);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(7.5)
      .text(label, x + 5, cy + 2, { width: labelW - 6 });
    doc.font('Helvetica').fillColor(SOFT)
      .text(String(val || '-'), x + labelW + 3, cy + 2, { width: valueW });
    cy += rh;
  });

  doc.strokeColor(BORDER).lineWidth(0.5)
    .moveTo(x + labelW, y + BAR_H).lineTo(x + labelW, y + totalH).stroke();

  if (iconWidth) {
    doc.moveTo(x + contentW, y + BAR_H).lineTo(x + contentW, y + totalH).stroke();
    const pad = 4;
    drawIcon(doc, x + contentW + pad, y + BAR_H + pad, iconWidth - pad * 2, totalH - BAR_H - pad * 2);
  }

  doc.lineWidth(1).rect(x, y, w, totalH).stroke(BORDER);
  doc.fillColor(INK);
  return y + totalH;
}

// ---------- Bordered bullet/numbered text box (terms, clauses) ----------

function measureTextBox(doc, items, w, opts = {}) {
  const size = opts.size || 7.5;
  const pad = 6;
  const innerW = w - pad * 2 - 12;
  doc.font('Helvetica').fontSize(size);
  const heights = items.map((t) => Math.max(9, doc.heightOfString(t, { width: innerW })));
  return BAR_H + pad + heights.reduce((a, b) => a + b + 3, 0) - 3 + pad;
}

function drawTextBox(doc, x, y, w, title, items, knownHeight, opts = {}) {
  const size = opts.size || 7.5;
  const pad = 6;
  const innerW = w - pad * 2 - 12;
  doc.font('Helvetica').fontSize(size);
  const heights = items.map((t) => Math.max(9, doc.heightOfString(t, { width: innerW })));
  const totalH = knownHeight || (BAR_H + pad + heights.reduce((a, b) => a + b + 3, 0) - 3 + pad);

  doc.lineWidth(1).rect(x, y, w, totalH).stroke(BORDER);
  barHeader(doc, x, y, w, title);

  let cy = y + BAR_H + pad;
  items.forEach((t, i) => {
    const label = opts.numbered ? `${i + 1}.` : '•';
    doc.font('Helvetica-Bold').fillColor(opts.numbered ? INK : GOLD).fontSize(size)
      .text(label, x + pad, cy, { width: 11 });
    doc.font('Helvetica').fillColor(SOFT).fontSize(size)
      .text(t, x + pad + 12, cy, { width: innerW });
    cy += heights[i] + 3;
  });
  doc.fillColor(INK);
  return y + totalH;
}

// ---------- Highlighted callout box (gold border + pale gold fill) ----------

function measureHighlightBox(doc, points, w) {
  const pad = 6;
  doc.font('Helvetica-Bold').fontSize(7.5);
  const heights = points.map((p) => Math.max(10, doc.heightOfString(p.text, { width: w - pad * 2 - 12 })));
  return BAR_H + pad + heights.reduce((a, b) => a + b + 4, 0) + pad;
}

function drawHighlightBox(doc, x, y, w, title, points, knownHeight) {
  const pad = 6;
  doc.font('Helvetica-Bold').fontSize(7.5);
  const heights = points.map((p) => Math.max(10, doc.heightOfString(p.text, { width: w - pad * 2 - 12 })));
  const totalH = knownHeight || (BAR_H + pad + heights.reduce((a, b) => a + b + 4, 0) + pad);

  doc.rect(x, y, w, totalH).fill(HIGHLIGHT_FILL);
  barHeader(doc, x, y, w, title);
  let ny = y + BAR_H + pad;
  points.forEach((p, i) => {
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GOLD).text('•', x + pad, ny, { width: 10 });
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(p.color || INK)
      .text(p.text, x + pad + 12, ny, { width: w - pad * 2 - 12 });
    ny += heights[i] + 4;
  });
  doc.lineWidth(1.4).rect(x, y, w, totalH).stroke(GOLD);
  doc.fillColor(INK);
  return y + totalH;
}

// Full-width gold-bordered band with bold text - used for statements that
// must stand out (e.g. the Delhi-only jurisdiction clause). Returns new y.
function drawHighlightBand(doc, y, text, color = INK) {
  const pad = 7;
  doc.font('Helvetica-Bold').fontSize(8.5);
  const textH = doc.heightOfString(text, { width: CONTENT_WIDTH - pad * 2 });
  const h = textH + pad * 2;
  if (y + h > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
  doc.rect(MARGIN, y, CONTENT_WIDTH, h).fill(HIGHLIGHT_FILL);
  doc.lineWidth(1.4).rect(MARGIN, y, CONTENT_WIDTH, h).stroke(GOLD);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(color)
    .text(text, MARGIN + pad, y + pad, { width: CONTENT_WIDTH - pad * 2, align: 'center' });
  doc.fillColor(INK);
  return y + h;
}

const TERMS_LIST = [
  'The customer confirms that they possess a valid Driving Licence and are legally permitted to drive/ride the rented vehicle.',
  'The vehicle is rented for personal use only and must not be used for racing, stunt riding, overloading or any illegal activities.',
  'The customer is responsible for all traffic challans, parking fines, penalties and other legal liabilities arising during the rental period.',
  'The customer shall return the vehicle in the same condition in which it was received, subject to normal wear and tear.',
  'In case of an accident, theft, damage or breakdown, the customer must immediately inform Sasta Safar Bike Rental and, where required, the police.',
  'Fuel, engine oil and other consumables are the customer’s responsibility.',
  'The customer is responsible for the vehicle until it is physically returned and accepted by the rental company/authorized representative.',
  'The security deposit shall be refunded after vehicle inspection and settlement of any applicable dues, subject to the agreed rental terms.',
  'The customer agrees to provide genuine and valid KYC/identity and driving-licence documents. Submission of false or invalid documents may result in cancellation of the rental.',
  'Late return may attract additional rental charges as per the clause below.',
];

const IMPORTANT_CLAUSES = [
  'The security deposit amount will be refunded only after the VEHICLE is returned in the same condition as was at the time of delivery.',
  'Any damages, loss of parts, accessories or documents caused during the rental period may be recovered from the customer.',
  'The rental company reserves the right to cancel the booking and take possession of the vehicle in case of misuse or breach of any terms.',
];

// ---------- Rental Agreement ----------

async function generateContractPdf(rental, outputPath) {
  const business = await settingsStore.getBusiness();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 0 });
      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      const sp = rental.secondParty || {};
      const bike = rental.bike || {};
      const terms = rental.terms || {};
      const delivery = rental.delivery || {};
      const signing = rental.signing || {};
      const fp = rental.firstParty || {};
      const witnesses = rental.witnesses || {};
      const isCar = bike.type === 'Car';
      const party = gstPartyOf(sp);
      // "Rs." rather than the rupee sign: the built-in PDF fonts can't render it.
      const lateReturnBullets = [
        'A grace period of 15 minutes may be allowed, subject to company approval.',
        'Delay of up to 1 hour: Rs. 100 + applicable GST.',
        'Delay of up to 2 hours: Rs. 200 + applicable GST.',
        "Delay exceeding 2 hours: One additional day's rental charge will apply.",
        'Any extension must be approved by Sasta Safar Bike Rental in advance.',
      ];

      let y = drawDocHeader(doc, business);
      y = drawDocTitle(doc, y, 'MOTOR VEHICLE RENTAL AGREEMENT', 'CUSTOMER COPY');
      y = drawInfoStrip(doc, y, [
        ['AGREEMENT NO.', String(rental.serialNo)],
        ['DATE', prettyDate(delivery.date)],
        ['CUSTOMER', sp.name || '-'],
        ['VEHICLE', bike.registrationNo || '-'],
      ]);

      // ---------- Row 1: Customer | Vehicle (with bike icon) ----------
      const customerRows = [
        ['Customer Name', sp.name],
        ['Father / Guardian', sp.guardianName],
        ['Mobile Number', sp.mobile],
        ['Permanent Address', sp.address],
        ['Aadhaar / ID No.', sp.idNo],
        ['Driving Licence No.', sp.dlNo],
        ['Licence Valid Till', sp.licenceValidTill],
        ...(party
          ? [['GST Party Name', party.name], ['GST Party Address', party.address], ['Party GSTIN', party.gstin]]
          : [['GSTIN', 'Unregistered']]),
      ];
      const vehicleRows = [
        ['Registration No.', bike.registrationNo],
        ['Vehicle Type', bike.type === 'Scooter' ? 'Scooty' : bike.type],
        ['Make / Model', bike.makeModel],
        ['Vehicle Colour', bike.colour],
        ['Odometer Reading', bike.odometerReading ? `${bike.odometerReading} km` : ''],
        ['Vehicle Condition', bike.condition],
      ];
      const PHOTO_ICON_W = 56;
      let leftY, rightY;
      {
        const custH = measureFieldBox(doc, customerRows, COL_WIDTH, PHOTO_ICON_W);
        const vehH = measureFieldBox(doc, vehicleRows, COL_WIDTH);
        const rowH = Math.max(custH, vehH);
        if (y + rowH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
        const drawPhoto = (d, px, py, pw, ph) => drawCustomerPhoto(d, px, py, pw, ph, rental.customerPhotoPath);
        drawFieldBox(doc, LEFT_X, y, COL_WIDTH, '1. CUSTOMER DETAILS', customerRows, custH, PHOTO_ICON_W, drawPhoto);
        drawFieldBox(doc, RIGHT_X, y, COL_WIDTH, '2. VEHICLE DETAILS', vehicleRows, vehH);
        leftY = y + custH;
        rightY = y + vehH;
      }

      // ---------- Row 2: Rental Details | Terms & Conditions ----------
      const rentalRows = [
        ['Rental Start', [terms.startDate, terms.startTime].filter(Boolean).join('  ')],
        ['Expected Return', [terms.returnDate, terms.returnTime].filter(Boolean).join('  ')],
        ['Rental Duration', terms.duration],
        ['Rental Charges / Day', terms.rentalChargesPerDay ? `Rs. ${terms.rentalChargesPerDay}` : ''],
        ['Total Rental Charges', terms.totalRentalCharges ? `Rs. ${terms.totalRentalCharges}` : ''],
        ['Security Deposit', terms.securityDeposit ? `Rs. ${terms.securityDeposit}` : ''],
        ['Total Amount', terms.totalAmount ? `Rs. ${terms.totalAmount}` : ''],
        ['Payment Mode', terms.paymentMode],
      ];
      {
        const startY = Math.max(leftY, rightY) + GAP;
        const rentH = measureFieldBox(doc, rentalRows, COL_WIDTH);
        const termsH = measureTextBox(doc, TERMS_LIST, COL_WIDTH, { numbered: true });
        const rowH = Math.max(rentH, termsH);
        let y2 = startY;
        if (y2 + rowH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y2 = MARGIN; }
        drawFieldBox(doc, LEFT_X, y2, COL_WIDTH, '3. RENTAL DETAILS', rentalRows, rentH);
        drawTextBox(doc, RIGHT_X, y2, COL_WIDTH, '4. TERMS & CONDITIONS', TERMS_LIST, termsH, { numbered: true });
        leftY = y2 + rentH;
        rightY = y2 + termsH;
      }

      // ---------- Important Clause (left column continues independently) ----------
      {
        const startY = leftY + GAP;
        const h = measureTextBox(doc, IMPORTANT_CLAUSES, COL_WIDTH);
        let y2 = startY;
        if (y2 + h > PAGE_HEIGHT - MARGIN) { doc.addPage(); y2 = MARGIN; }
        leftY = drawTextBox(doc, LEFT_X, y2, COL_WIDTH, 'IMPORTANT CLAUSE', IMPORTANT_CLAUSES, h);
      }

      // ---------- Important Notice (gold highlight) | Late Return Charges ----------
      y = Math.max(leftY, rightY) + GAP;
      {
        const noticePoints = [
          { text: `INSURANCE OF THE ${isCar ? 'DRIVER' : 'RIDER'} IS NOT COVERED. The customer ${isCar ? 'drives' : 'rides'} at their own risk.`, color: DANGER },
          ...(isCar ? [] : [{ text: `Helmet will be provided by ${business.name}.`, color: GREEN }]),
          { text: 'Luggage facility can be availed by paying Rs. 50 per day (optional, on request).', color: INK },
          { text: 'Vehicle entry is restricted in the Chandni Chowk area from 9:00 AM to 9:00 PM.', color: INK },
        ];
        const noticeH = measureHighlightBox(doc, noticePoints, COL_WIDTH);
        const lateH = measureTextBox(doc, lateReturnBullets, COL_WIDTH, { numbered: true });
        const rowH = Math.max(noticeH, lateH);
        if (y + rowH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }

        drawHighlightBox(doc, LEFT_X, y, COL_WIDTH, 'IMPORTANT NOTICE', noticePoints, noticeH);
        drawTextBox(doc, RIGHT_X, y, COL_WIDTH, 'LATE RETURN CHARGES', lateReturnBullets, lateH, { numbered: true });

        y += rowH + GAP;
      }

      // ---------- Details of Delivery bar ----------
      {
        if (y + BAR_H > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
        doc.rect(MARGIN, y, 130, BAR_H).fill(INK);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5)
          .text('DETAILS OF DELIVERY', MARGIN + 6, y + 5, { width: 124 });
        doc.lineWidth(1).rect(MARGIN + 130, y, CONTENT_WIDTH - 130, BAR_H).stroke(BORDER);
        doc.fillColor(INK).font('Helvetica').fontSize(7.5)
          .text(`Date: ${prettyDate(delivery.date)}     Time: ${delivery.time || '-'}     Place: ${delivery.place || '-'}`,
            MARGIN + 130 + 8, y + 5, { width: CONTENT_WIDTH - 130 - 16 });
        y += BAR_H + 8;
      }

      y = drawHighlightBand(doc, y, JURISDICTION_TEXT) + 10;

      // ---------- Signature row: Witnesses | Customer | Company | Seal ----------
      const sigColW = (CONTENT_WIDTH - GAP * 3) / 4;
      const sigX = [MARGIN, MARGIN + sigColW + GAP, MARGIN + 2 * (sigColW + GAP), MARGIN + 3 * (sigColW + GAP)];
      const sigBoxH = 80;

      if (y + sigBoxH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }

      doc.lineWidth(1).rect(sigX[0], y, sigColW, sigBoxH).stroke(BORDER);
      barHeader(doc, sigX[0], y, sigColW, 'WITNESSES');
      doc.font('Helvetica').fontSize(7).fillColor(INK);
      doc.text(`1. ${witnesses.name1 || '-'}`, sigX[0] + 6, y + 22, { width: sigColW - 12 });
      doc.text(`Mobile: ${witnesses.mobile1 || '-'}`, sigX[0] + 6, y + 32, { width: sigColW - 12 });
      doc.text(`2. ${witnesses.name2 || '-'}`, sigX[0] + 6, y + 48, { width: sigColW - 12 });
      doc.text(`Mobile: ${witnesses.mobile2 || '-'}`, sigX[0] + 6, y + 58, { width: sigColW - 12 });

      doc.lineWidth(1).rect(sigX[1], y, sigColW, sigBoxH).stroke(BORDER);
      barHeader(doc, sigX[1], y, sigColW, 'CUSTOMER SIGNATURE');
      if (rental.signatures && rental.signatures.secondPartyImagePath && fs.existsSync(rental.signatures.secondPartyImagePath)) {
        doc.image(rental.signatures.secondPartyImagePath, sigX[1] + 6, y + 21, { fit: [sigColW - 12, 28] });
      }
      doc.font('Helvetica').fontSize(7).fillColor(INK)
        .text(sp.name || '', sigX[1] + 6, y + 52, { width: sigColW - 12 });
      doc.text(`${prettyDate(signing.date)}  ${signing.time || ''}`, sigX[1] + 6, y + 61, { width: sigColW - 12 });

      doc.lineWidth(1).rect(sigX[2], y, sigColW, sigBoxH).stroke(BORDER);
      barHeader(doc, sigX[2], y, sigColW, `FOR ${business.parent}`);
      if (rental.signatures && rental.signatures.firstPartyImagePath && fs.existsSync(rental.signatures.firstPartyImagePath)) {
        doc.image(rental.signatures.firstPartyImagePath, sigX[2] + 6, y + 21, { fit: [sigColW - 12, 28] });
      }
      doc.font('Helvetica').fontSize(7).fillColor(INK)
        .text(fp.signatoryName || business.authorizedSignatory || '', sigX[2] + 6, y + 52, { width: sigColW - 12 });
      doc.text(`${prettyDate(signing.date)}  ${signing.time || ''}`, sigX[2] + 6, y + 61, { width: sigColW - 12 });

      doc.lineWidth(1).rect(sigX[3], y, sigColW, sigBoxH).stroke(BORDER);
      const sealCx = sigX[3] + sigColW / 2;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(GOLD)
        .text('RIDE SAFE', sigX[3], y + 16, { width: sigColW, align: 'center' });
      doc.fillColor(INK).text('RIDE SMART', sigX[3], y + 27, { width: sigColW, align: 'center' });
      doc.font('Helvetica').fontSize(6.5).fillColor(MUTED)
        .text(business.name, sigX[3], y + 38, { width: sigColW, align: 'center', characterSpacing: 0.5 });
      [-14, 0, 14].forEach((dx) => drawStar(doc, sealCx + dx, y + 55, 5, 2.2));
      doc.fillColor(INK);

      y += sigBoxH + 8;

      drawFooterMeta(doc, `Agreement ${rental.serialNo} · Generated on ${formatGeneratedLabel(new Date())}`, `${business.name} · ${business.parent}`);

      // ---------- Safety reminder bar ----------
      if (y + BAR_H > PAGE_HEIGHT - MARGIN - 22) { doc.addPage(); y = MARGIN; }
      doc.rect(MARGIN, y, CONTENT_WIDTH, BAR_H).fill(INK);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7)
        .text(`IMPORTANT: DRIVE SAFE, ${isCar ? 'WEAR SEATBELT' : 'WEAR HELMET'} & FOLLOW TRAFFIC RULES.   |   THANK YOU FOR CHOOSING ${business.name}!`,
          MARGIN + 6, y + 5, { width: CONTENT_WIDTH - 12, align: 'center' });

      doc.end();
      stream.on('finish', () => resolve(outputPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

// ---------- Return / Settlement Invoice (generated when a rental is returned) ----------

async function generateReturnInvoicePdf(rental, settlement, outputPath) {
  const business = await settingsStore.getBusiness();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 0 });
      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      const sp = rental.secondParty || {};
      const bike = rental.bike || {};
      const terms = rental.terms || {};
      const actualReturn = rental.actualReturn || {};
      const placeOfSupply = placeOfSupplyFor(rental, business);

      let y = drawDocHeader(doc, business);
      y = drawDocTitle(doc, y, 'VEHICLE RETURN & SETTLEMENT INVOICE', 'ORIGINAL FOR RECIPIENT');
      y = drawInfoStrip(doc, y, [
        ['INVOICE NO.', `RV-${rental.serialNo}`],
        ['INVOICE DATE', prettyDate(actualReturn.date)],
        ['RENTAL / AGREEMENT NO.', `RNT-${rental.serialNo}`],
        ['PLACE OF SUPPLY', placeOfSupply],
      ]);

      // ---------- Rental summary ----------
      const party = gstPartyOf(sp);
      const infoRows = [
        ['Customer', sp.name],
        ['Mobile', `+91 ${sp.mobile || '-'}`],
        ...(party
          ? [['Billed To (GST Party)', `${party.name}, ${party.address}`], ['Party GSTIN', party.gstin]]
          : [['Customer GSTIN', 'Unregistered (B2C)']]),
        ['Vehicle', `${bike.makeModel || ''} (${bike.registrationNo || ''})`],
        ['Rental Period', `${prettyDate(terms.startDate)} ${terms.startTime || ''}  to  ${prettyDate(terms.returnDate)} ${terms.returnTime || ''}`],
        ['Actual Return', `${prettyDate(actualReturn.date)} ${actualReturn.time || ''}`],
        ['Usage', settlement.usageLabel || '-'],
        ['Odometer', actualReturn.odometerReading ? `${Number(actualReturn.odometerReading).toLocaleString('en-IN')} km` : '-'],
      ];
      const summaryH = measureFieldBox(doc, infoRows, CONTENT_WIDTH);
      if (y + summaryH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
      drawFieldBox(doc, MARGIN, y, CONTENT_WIDTH, 'RENTAL SUMMARY', infoRows, summaryH);
      y += summaryH + 12;

      // ---------- Charges table ----------
      const colAmountW = 95;
      const colDescW = CONTENT_WIDTH - colAmountW;
      if (y + BAR_H > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
      doc.rect(MARGIN, y, CONTENT_WIDTH, BAR_H).fill(INK);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5)
        .text('DESCRIPTION', MARGIN + 8, y + 5, { width: colDescW - 16 });
      doc.text('AMOUNT (Rs.)', MARGIN + colDescW, y + 5, { width: colAmountW - 8, align: 'right' });
      doc.fillColor(INK);
      let rowY = y + BAR_H;

      const drawRow = (label, value, opts = {}) => {
        const rh = 16;
        if (opts.zebra) doc.rect(MARGIN, rowY, CONTENT_WIDTH, rh).fill(ZEBRA);
        doc.fillColor(INK).font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8)
          .text(label, MARGIN + 8, rowY + 4, { width: colDescW - 16 });
        doc.text(`Rs. ${Number(value || 0).toFixed(2)}`, MARGIN + colDescW, rowY + 4, { width: colAmountW - 8, align: 'right' });
        rowY += rh;
      };

      const tableRows = [
        ['Rental Charges (booked)', settlement.bookedRent],
        ['Late Return Charges', settlement.lateReturn],
        ['Damage Charges', settlement.damageCharges],
        ['Fuel Charges', settlement.fuelCharges],
        ['Other Charges', settlement.otherCharges],
      ];
      tableRows.forEach(([label, amt], i) => drawRow(label, amt, { zebra: i % 2 === 1 }));
      doc.moveTo(MARGIN, rowY).lineTo(MARGIN + CONTENT_WIDTH, rowY).lineWidth(0.5).stroke(BORDER);
      drawRow('Taxable Value', settlement.taxableValue, { bold: true });
      drawRow('CGST @ 9%', settlement.cgst);
      drawRow('SGST @ 9%', settlement.sgst);
      drawRow('IGST @ 18%', settlement.igst);
      doc.moveTo(MARGIN, rowY).lineTo(MARGIN + CONTENT_WIDTH, rowY).lineWidth(0.5).stroke(BORDER);
      drawRow('FINAL INVOICE TOTAL', settlement.finalInvoiceTotal, { bold: true });
      drawRow('Less: Rent Already Paid', -settlement.rentAlreadyPaid);
      doc.moveTo(MARGIN, rowY).lineTo(MARGIN + CONTENT_WIDTH, rowY).lineWidth(0.5).stroke(BORDER);
      drawRow('BALANCE DUE', settlement.balanceDue, { bold: true });

      doc.lineWidth(1).rect(MARGIN, y, CONTENT_WIDTH, rowY - y).stroke(BORDER);
      y = rowY + 12;

      // ---------- Deposit / refund banner ----------
      const depositH = 40;
      if (y + depositH > PAGE_HEIGHT - MARGIN) { doc.addPage(); y = MARGIN; }
      doc.lineWidth(1).rect(MARGIN, y, CONTENT_WIDTH, depositH).stroke(BORDER);
      doc.font('Helvetica').fontSize(8).fillColor(MUTED)
        .text(`Security Deposit Held: Rs. ${settlement.securityDeposit.toFixed(2)}`, MARGIN + 8, y + 8, { width: CONTENT_WIDTH - 16 });
      const isRefund = settlement.outstandingBalance <= 0;
      const refundLabel = isRefund
        ? `Deposit Refund to customer (${actualReturn.settlementMode || 'Cash'}): Rs. ${settlement.depositRefund.toFixed(2)}`
        : `Outstanding balance from customer: Rs. ${settlement.outstandingBalance.toFixed(2)}`;
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(isRefund ? GREEN : INK)
        .text(refundLabel, MARGIN + 8, y + 21, { width: CONTENT_WIDTH - 16 });
      doc.fillColor(INK);
      y += depositH + 10;

      if (actualReturn.remarks) {
        doc.font('Helvetica-Bold').fontSize(7.5).text('Remarks:', MARGIN, y, { width: 60 });
        doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
          .text(actualReturn.remarks, MARGIN + 60, y, { width: CONTENT_WIDTH - 60 });
        doc.fillColor(INK);
        y += 20;
      }

      drawFooterMeta(doc, `Return Invoice RV-${rental.serialNo} · Generated on ${formatGeneratedLabel(new Date())}`, `${business.name} · ${business.parent}`);

      doc.end();
      stream.on('finish', () => resolve(outputPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

// ---------- Tax Invoice (generated when a rental is created) ----------

async function generateTaxInvoicePdf(rental, outputPath) {
  const business = await settingsStore.getBusiness();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 0 });
      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      const sp = rental.secondParty || {};
      const bike = rental.bike || {};
      const terms = rental.terms || {};
      const fp = rental.firstParty || {};

      const invoiceNo = `INV-RNT-${rental.serialNo}`;
      const agreementNo = `RNT-${rental.serialNo}`;
      const invoiceDate = prettyDate(terms.startDate);
      const placeOfSupply = placeOfSupplyFor(rental, business);

      const rate = Number(terms.rentalChargesPerDay) || 0;
      const durationDays = (parseInt(terms.duration, 10) || 1);
      const taxableValue = Number(terms.totalRentalCharges) || (rate * durationDays);
      const { cgst, sgst, igst, total: totalTax } = computeGst(taxableValue, sp.gstin, business.gstin);
      const rawTotal = taxableValue + totalTax;
      const invoiceTotal = Math.round(rawTotal);
      const roundOff = Math.round((invoiceTotal - rawTotal) * 100) / 100;
      const securityDeposit = Number(terms.securityDeposit) || 0;

      let y = drawDocHeader(doc, business);
      y = drawDocTitle(doc, y, 'TAX INVOICE', 'ORIGINAL FOR RECIPIENT');
      y = drawInfoStrip(doc, y, [
        ['INVOICE NO.', invoiceNo], ['INVOICE DATE', invoiceDate],
        ['RENTAL / AGREEMENT NO.', agreementNo], ['PLACE OF SUPPLY', placeOfSupply],
      ]);

      // ---------- billed to / rental details ----------
      const detColW = (CONTENT_WIDTH - 14) / 2;
      const detTextW = detColW - 16;
      const aadhaar = maskAadhaar(sp.idNo);
      const party = gstPartyOf(sp);
      // Registered party -> bill the party; the rider is listed underneath.
      const billedName = party ? party.name : (sp.name || '-');
      const billedLines = party
        ? [
          { text: party.address },
          { text: `GSTIN: ${party.gstin}`, bold: true },
          { text: `Rider: ${sp.name || '-'} · +91 ${sp.mobile || '-'}` },
        ]
        : [
          { text: sp.address || '-' },
          { text: `Mobile: +91 ${sp.mobile || '-'}` },
          { text: 'GSTIN: Unregistered (B2C)' },
        ];
      // Shown as recorded: only the mobile number is verified, not the ID.
      if (aadhaar) billedLines.push({ text: `Aadhaar / ID: ${aadhaar}` });
      const rentalLines = [
        { text: `Vehicle: ${bike.registrationNo || '-'} · ${bike.makeModel || '-'}` },
        { text: `Out: ${prettyDate(terms.startDate)}, ${terms.startTime || ''}${bike.odometerReading ? ` · Odo ${Number(bike.odometerReading).toLocaleString('en-IN')} km` : ''}` },
        { text: `Expected return: ${prettyDate(terms.returnDate)}, ${terms.returnTime || ''}` },
        { text: `Mode of Payment: ${terms.paymentMode || 'Cash'} (${cashOrBank(terms.paymentMode)})`, bold: true },
        { text: 'Reverse Charge: No' },
      ];
      if (rental.actualReturn && rental.actualReturn.date) {
        const expectedAt = dateUtils.parseDisplayDateTime(terms.returnDate, terms.returnTime);
        const actualAt = dateUtils.parseDisplayDateTime(rental.actualReturn.date, rental.actualReturn.time);
        const isLate = expectedAt && actualAt && actualAt > expectedAt;
        rentalLines.push({
          text: `Actual return: ${prettyDate(rental.actualReturn.date)}, ${rental.actualReturn.time || ''}${isLate ? ' (Delayed)' : ''}`,
          danger: isLate,
        });
      }
      const setLineFont = (line) => {
        doc.font(line.bold || line.danger ? 'Helvetica-Bold' : 'Helvetica').fontSize(8)
          .fillColor(line.danger ? DANGER : (line.color || (line.bold ? INK : MUTED)));
      };
      const linesHeight = (lines) => lines.reduce((sum, line) => {
        setLineFont(line);
        return sum + doc.heightOfString(line.text, { width: detTextW }) + 2;
      }, 0);
      doc.font('Helvetica-Bold').fontSize(9.5);
      const billedNameH = doc.heightOfString(billedName, { width: detTextW });
      const detH = Math.max(20 + billedNameH + 2 + linesHeight(billedLines), 22 + linesHeight(rentalLines)) + 8;

      doc.lineWidth(1).rect(MARGIN, y, detColW, detH).stroke(BORDER);
      doc.lineWidth(1).rect(MARGIN + detColW + 14, y, detColW, detH).stroke(BORDER);

      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text('BILLED TO', MARGIN + 8, y + 8);
      doc.font('Helvetica-Bold').fontSize(9.5).text(billedName, MARGIN + 8, y + 20, { width: detTextW });
      let by = y + 20 + billedNameH + 2;
      billedLines.forEach((line) => {
        setLineFont(line);
        doc.text(line.text, MARGIN + 8, by, { width: detTextW });
        by += doc.heightOfString(line.text, { width: detTextW }) + 2;
      });

      const rX2 = MARGIN + detColW + 22;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text('RENTAL DETAILS', rX2, y + 8);
      let ry = y + 22;
      rentalLines.forEach((line) => {
        setLineFont(line);
        doc.text(line.text, rX2, ry, { width: detTextW });
        ry += doc.heightOfString(line.text, { width: detTextW }) + 2;
      });

      y += detH + 12;

      // ---------- line items table ----------
      const cols = { num: 22, desc: CONTENT_WIDTH - 22 - 55 - 45 - 60 - 65, sac: 55, qty: 45, rate: 60, amt: 65 };
      const colX = {
        num: MARGIN, desc: MARGIN + cols.num, sac: MARGIN + cols.num + cols.desc,
        qty: MARGIN + cols.num + cols.desc + cols.sac, rate: MARGIN + cols.num + cols.desc + cols.sac + cols.qty,
        amt: MARGIN + cols.num + cols.desc + cols.sac + cols.qty + cols.rate,
      };
      doc.rect(MARGIN, y, CONTENT_WIDTH, BAR_H).fill(INK);
      doc.fillColor('#fff').font('Helvetica-Bold').fontSize(7.5);
      doc.text('#', colX.num + 4, y + 5, { width: cols.num - 8 });
      doc.text('DESCRIPTION OF SERVICE', colX.desc + 4, y + 5, { width: cols.desc - 8 });
      doc.text('SAC', colX.sac + 4, y + 5, { width: cols.sac - 8 });
      doc.text('QTY', colX.qty + 4, y + 5, { width: cols.qty - 8, align: 'center' });
      doc.text('RATE (Rs.)', colX.rate + 4, y + 5, { width: cols.rate - 8, align: 'right' });
      doc.text('AMOUNT (Rs.)', colX.amt + 4, y + 5, { width: cols.amt - 8, align: 'right' });
      doc.fillColor(INK);
      y += BAR_H;

      const desc1 = `${bike.type === 'Car' ? 'Four' : 'Two'}-wheeler rental service — ${bike.makeModel || '-'} (${bike.registrationNo || '-'})`;
      const desc2 = `${prettyDate(terms.startDate)}, ${terms.startTime || ''} to ${prettyDate(terms.returnDate)}, ${terms.returnTime || ''}`;
      doc.font('Helvetica-Bold').fontSize(8);
      const desc1H = doc.heightOfString(desc1, { width: cols.desc - 8 });
      doc.font('Helvetica').fontSize(8);
      const desc2H = doc.heightOfString(desc2, { width: cols.desc - 8 });
      const desc2Y = y + 6 + desc1H + 3;
      const rowH2 = Math.max(32, 6 + desc1H + 3 + desc2H + 6);

      doc.font('Helvetica').fontSize(8).fillColor(INK);
      doc.text('1', colX.num + 4, y + 6, { width: cols.num - 8 });
      doc.font('Helvetica-Bold').text(desc1, colX.desc + 4, y + 6, { width: cols.desc - 8 });
      doc.font('Helvetica').fillColor(MUTED).text(desc2, colX.desc + 4, desc2Y, { width: cols.desc - 8 });
      doc.fillColor(INK).text('996601', colX.sac + 4, y + 6, { width: cols.sac - 8 });
      doc.text(`${durationDays} Day`, colX.qty + 4, y + 6, { width: cols.qty - 8, align: 'center' });
      doc.text(fmtMoney(rate), colX.rate + 4, y + 6, { width: cols.rate - 8, align: 'right' });
      doc.font('Helvetica-Bold').text(fmtMoney(taxableValue), colX.amt + 4, y + 6, { width: cols.amt - 8, align: 'right' });

      doc.lineWidth(1).rect(MARGIN, y - BAR_H, CONTENT_WIDTH, BAR_H + rowH2).stroke(BORDER);
      [cols.num, cols.num + cols.desc, cols.num + cols.desc + cols.sac, cols.num + cols.desc + cols.sac + cols.qty, cols.num + cols.desc + cols.sac + cols.qty + cols.rate]
        .forEach((off) => doc.moveTo(MARGIN + off, y - BAR_H).lineTo(MARGIN + off, y + rowH2).stroke(BORDER));
      y += rowH2 + 12;

      // ---------- amount in words + mini GST table (left) / totals (right) ----------
      const leftW = CONTENT_WIDTH * 0.56;
      const rightW = CONTENT_WIDTH - leftW - 14;
      const rightX2 = MARGIN + leftW + 14;

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK).text('AMOUNT IN WORDS', MARGIN, y);
      doc.font('Helvetica-Bold').fontSize(9).text(`Indian Rupees ${numberToWordsIndian(invoiceTotal)} Only`, MARGIN, y + 12, { width: leftW });

      const miniY = y + 34;
      const miniRest = leftW - 42;
      const miniCols = [42, miniRest * 0.22, miniRest * 0.18, miniRest * 0.18, miniRest * 0.19, miniRest * 0.23];
      const miniHeaders = ['SAC', 'TAXABLE', 'CGST 9%', 'SGST 9%', 'IGST 18%', 'TOTAL TAX'];
      const miniValues = ['996601', fmtMoney(taxableValue), fmtMoney(cgst), fmtMoney(sgst), fmtMoney(igst), fmtMoney(totalTax)];
      let mx = MARGIN;
      doc.lineWidth(1).rect(MARGIN, miniY, leftW, 32).stroke(BORDER);
      miniCols.forEach((w, i) => {
        if (i) doc.moveTo(mx, miniY).lineTo(mx, miniY + 32).stroke(BORDER);
        doc.font('Helvetica-Bold').fontSize(6.5).fillColor(MUTED).text(miniHeaders[i], mx + 4, miniY + 5, { width: w - 8, align: i === 0 ? 'left' : 'right' });
        doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(miniValues[i], mx + 4, miniY + 17, { width: w - 8, align: i === 0 ? 'left' : 'right' });
        mx += w;
      });
      doc.moveTo(MARGIN, miniY + 16).lineTo(MARGIN + leftW, miniY + 16).lineWidth(0.5).stroke(BORDER);

      const totalsRows = [
        ['Sub Total', fmtMoney(taxableValue)], ['Taxable Value', fmtMoney(taxableValue)],
        ['CGST @ 9%', fmtMoney(cgst)], ['SGST @ 9%', fmtMoney(sgst)], ['IGST @ 18%', fmtMoney(igst)],
        ['Round Off', fmtMoney(roundOff)],
      ];
      doc.lineWidth(1).rect(rightX2, y - 2, rightW, 15.5 * totalsRows.length + 30).stroke(BORDER);
      let ty = y + 4;
      totalsRows.forEach(([label, val]) => {
        doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(label, rightX2 + 8, ty, { width: rightW - 90 });
        doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(val, rightX2 + rightW - 90, ty, { width: 82, align: 'right' });
        ty += 15.5;
      });
      doc.moveTo(rightX2, ty).lineTo(rightX2 + rightW, ty).lineWidth(0.5).stroke(BORDER);
      doc.rect(rightX2, ty, rightW, 24).fill(INK);
      doc.fillColor('#fff').font('Helvetica-Bold').fontSize(9.5).text('Invoice Total', rightX2 + 8, ty + 7, { width: rightW - 100 });
      doc.fontSize(10.5).text(`Rs. ${fmtMoney(invoiceTotal)}`, rightX2 + rightW - 100, ty + 6, { width: 92, align: 'right' });
      doc.fillColor(INK);

      y = Math.max(miniY + 32, ty + 24) + 14;

      // ---------- payment & security deposit summary ----------
      doc.rect(MARGIN, y, CONTENT_WIDTH, BAR_H).fill(INK);
      doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8).text('PAYMENT & SECURITY DEPOSIT SUMMARY', MARGIN + 8, y + 5);
      doc.fillColor(INK);
      y += BAR_H;

      // Only the rent (and deposit) is collected at pickup; GST is collected
      // at return. Once returned, the settlement invoice carries the dues, so
      // this copy points to it and shows what happened to the deposit.
      const settlement = rental.actualReturn && rental.actualReturn.settlement;
      const depositRefunded = settlement ? Number(settlement.depositRefund) || 0 : 0;
      const payGridRows = [
        ['Payment Received In', cashOrBank(terms.paymentMode), 'Mode of Payment', terms.paymentMode || 'Cash'],
        ['Rent Received at Pickup', `Rs. ${fmtMoney(taxableValue)}`,
          ...(settlement
            ? ['GST & Other Dues', `See return invoice RV-${rental.serialNo}`]
            : ['GST Due at Return', `Rs. ${fmtMoney(totalTax)}`])],
        ['Deposit Received', `Rs. ${fmtMoney(securityDeposit)} (non-taxable)`,
          'Adjusted vs Dues', `Rs. ${fmtMoney(settlement ? securityDeposit - depositRefunded : 0)}`],
        ['Deposit Refunded', settlement ? `Rs. ${fmtMoney(depositRefunded)}` : '—',
          'Deposit Held', `Rs. ${fmtMoney(settlement ? 0 : securityDeposit)}`],
      ];
      const payRowH = 18;
      const payGridH = payRowH * payGridRows.length;
      doc.lineWidth(1).rect(MARGIN, y, CONTENT_WIDTH, payGridH).stroke(BORDER);
      doc.moveTo(MARGIN + CONTENT_WIDTH / 2, y).lineTo(MARGIN + CONTENT_WIDTH / 2, y + payGridH).stroke(BORDER);
      payGridRows.forEach((row, i) => {
        if (i) doc.moveTo(MARGIN, y + payRowH * i).lineTo(MARGIN + CONTENT_WIDTH, y + payRowH * i).lineWidth(0.5).stroke(BORDER);
        const ry2 = y + payRowH * i + 5;
        doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(row[0], MARGIN + 8, ry2, { width: 108 });
        doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(row[1], MARGIN + 116, ry2, { width: CONTENT_WIDTH / 2 - 124 });
        doc.font('Helvetica').fillColor(MUTED).text(row[2], MARGIN + CONTENT_WIDTH / 2 + 8, ry2, { width: 108 });
        doc.font('Helvetica-Bold').fillColor(INK).text(row[3], MARGIN + CONTENT_WIDTH / 2 + 116, ry2, { width: CONTENT_WIDTH / 2 - 124 });
      });
      y += payGridH + 14;

      // ---------- bank details / notes ----------
      const hasBank = business.bankName || business.bankAccountNo || business.bankIfsc || business.bankUpi;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text('BANK DETAILS', MARGIN, y);
      let bky = y + 12;
      if (hasBank) {
        if (business.bankName || business.bankAccountNo) {
          doc.font('Helvetica').fontSize(8).fillColor(MUTED)
            .text(`${business.bankName || ''}${business.bankName && business.bankAccountNo ? ' · A/c ' : ''}${business.bankAccountNo || ''}`, MARGIN, bky, { width: leftW });
          bky += 12;
        }
        if (business.bankIfsc) { doc.text(`IFSC: ${business.bankIfsc}`, MARGIN, bky, { width: leftW }); bky += 12; }
        if (business.bankUpi) { doc.font('Helvetica-Bold').fillColor(INK).text(`UPI: ${business.bankUpi}`, MARGIN, bky, { width: leftW }); bky += 12; }
      } else {
        doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('Not configured — add bank details in Settings.', MARGIN, bky, { width: leftW });
        bky += 12;
      }

      const notes = [
        'Security deposit is refundable and does not form part of taxable value.',
        'Rental of motor vehicle — SAC 996601.',
        'GST is collected at the time of vehicle return.',
      ];
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text('Notes', rightX2, y, { width: rightW });
      let nty = y + 12;
      notes.forEach((n, i) => {
        doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(`${i + 1}. ${n}`, rightX2, nty, { width: rightW });
        nty += doc.heightOfString(`${i + 1}. ${n}`, { width: rightW }) + 2;
      });

      y = drawHighlightBand(doc, Math.max(bky, nty) + 8, JURISDICTION_TEXT) + 28;

      // ---------- signatures ----------
      const sigColW2 = CONTENT_WIDTH / 2 - 10;
      doc.moveTo(MARGIN, y).lineTo(MARGIN + 140, y).lineWidth(0.8).stroke(BORDER);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(sp.name || '-', MARGIN, y + 4, { width: sigColW2 });
      doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text("Customer's Signature", MARGIN, y + 15, { width: sigColW2 });

      doc.moveTo(rightX2, y).lineTo(rightX2 + 140, y).lineWidth(0.8).stroke(BORDER);
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(`For ${business.parent}`, rightX2, y + 4, { width: sigColW2 });
      const signatory = fp.signatoryName || business.authorizedSignatory;
      doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
        .text(`Authorised Signatory${signatory ? ` — ${signatory}` : ''}`, rightX2, y + 15, { width: sigColW2 });

      drawFooterMeta(doc, `Tax Invoice ${invoiceNo} · Generated on ${formatGeneratedLabel(new Date())}`, `${business.name} · ${business.parent}`);

      doc.end();
      stream.on('finish', () => resolve(outputPath));
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generateContractPdf, generateReturnInvoicePdf, generateTaxInvoicePdf };
