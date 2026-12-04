const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const db = require('../services/db');
const store = require('../services/rentalsStore');
const otpStore = require('../services/otpStore');
const vehiclesStore = require('../services/vehiclesStore');
const customersStore = require('../services/customersStore');
const settingsStore = require('../services/settingsStore');
const whatsappService = require('../services/whatsappService');
const { generateContractPdf, generateReturnInvoicePdf, generateTaxInvoicePdf } = require('../services/pdfGenerator');
const { computeSettlement } = require('../services/settlementCalc');
const { normalizeGstin, isValidGstin } = require('../services/gst');
const { validateRentalInput, validateReturnInput } = require('../services/rentalValidation');
const requireAuth = require('../middleware/requireAuth');
const asyncRouter = require('../middleware/asyncRouter');

const router = asyncRouter();

const DATA_DIR = require('../services/dataDir');
const SIGNATURES_DIR = path.join(DATA_DIR, 'signatures');
const PDFS_DIR = path.join(DATA_DIR, 'pdfs');
const DOCS_DIR = path.join(DATA_DIR, 'documents');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');

const IMAGE_MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

// A validation failure raised inside a transaction: rolls it back and is
// returned to the client with this status/message.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ensureDirs() {
  [SIGNATURES_DIR, PDFS_DIR, DOCS_DIR, PHOTOS_DIR].forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });
}

function documentToJson(rentalId, doc) {
  return {
    id: doc.id,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    uploadedAt: doc.uploadedAt,
    url: `/api/rentals/${rentalId}/documents/${doc.id}`,
  };
}

function saveSignature(id, label, dataUrl) {
  if (!dataUrl) return null;
  const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  ensureDirs();
  const filePath = path.join(SIGNATURES_DIR, `${id}-${label}.png`);
  fs.writeFileSync(filePath, Buffer.from(match[1], 'base64'));
  return filePath;
}

// Customer photo printed on the rental agreement. JPEG/PNG only, since those
// are the formats PDFKit can embed (the client converts to JPEG before upload).
function saveCustomerPhoto(id, dataUrl) {
  const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  ensureDirs();
  const filePath = path.join(PHOTOS_DIR, `${id}-customer.${match[1] === 'png' ? 'png' : 'jpg'}`);
  fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
  return filePath;
}

function fileExists(p) {
  return !!p && fs.existsSync(p);
}

// Sends the agreement + tax invoice to the customer on WhatsApp and records
// the outcome on the rental as `whatsapp` ({ status, to, messages, error,
// updatedAt }). Never throws - a WhatsApp problem must not affect the rental.
async function dispatchWhatsApp(rentalId) {
  const stamp = () => new Date().toISOString();
  try {
    await store.updateRecord(rentalId, { whatsapp: { status: 'sending', updatedAt: stamp() } });
    const result = await whatsappService.sendRentalDocuments(await store.getById(rentalId));
    await store.updateRecord(rentalId, {
      whatsapp: {
        status: result.devMode ? 'dev-mode' : 'sent',
        to: result.to,
        messages: result.messages,
        updatedAt: stamp(),
      },
    });
  } catch (err) {
    console.error(`WhatsApp send failed for rental ${rentalId}:`, err.message);
    await store.updateRecord(rentalId, { whatsapp: { status: 'failed', error: err.message, updatedAt: stamp() } })
      .catch((e) => console.error('Could not record WhatsApp failure:', e.message));
  }
  const rental = await store.getById(rentalId).catch(() => null);
  return rental ? rental.whatsapp : null;
}

router.get('/next-serial', requireAuth, async (req, res) => {
  res.json({ serialNo: await store.peekNextSerial() });
});

router.post('/', requireAuth, async (req, res) => {
  const body = req.body || {};
  const mobile = body.secondParty && body.secondParty.mobile;
  const required = [
    body.secondParty && body.secondParty.name,
    mobile,
    body.bike && body.bike.registrationNo,
    body.terms && body.terms.startDate,
    body.terms && body.terms.returnDate,
  ];
  if (required.some((v) => !v)) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (!/^[6-9]\d{9}$/.test(String(mobile).trim())) {
    return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  }
  if (!/^data:image\/(jpeg|png);base64,/.test(String(body.customerPhoto || ''))) {
    return res.status(400).json({ error: 'Customer photo is required (JPG or PNG).' });
  }

  const checked = validateRentalInput(body.terms, body.bike);
  if (checked.error) return res.status(400).json({ error: checked.error });

  // Optional Party GST details (B2B billing). When present they replace
  // the customer as the "billed to" party on the tax invoice / agreement.
  const secondParty = {
    ...body.secondParty,
    gstin: normalizeGstin(body.secondParty.gstin),
    gstPartyName: String(body.secondParty.gstPartyName || '').trim(),
    gstPartyAddress: String(body.secondParty.gstPartyAddress || '').trim(),
  };
  if (secondParty.gstin || secondParty.gstPartyName || secondParty.gstPartyAddress) {
    if (!secondParty.gstPartyName || !secondParty.gstPartyAddress) {
      return res.status(400).json({ error: 'Party Name and Party Address are required for a B2B deal.' });
    }
    if (!isValidGstin(secondParty.gstin)) {
      return res.status(400).json({ error: 'Party GSTIN Number is not valid.' });
    }
  }

  let record;
  try {
    // One transaction: OTP consumed, vehicle locked + marked Rented, rental
    // created and its PDFs generated - or none of it (no half-saved rental,
    // no vehicle stuck on Rented, OTP still usable for a retry).
    record = await db.withTransaction(async (client) => {
      // OTP is checked only while WhatsApp OTP verification is turned on.
      if (whatsappService.OTP_ENABLED
        && !(await otpStore.consumeVerification(mobile, body.verificationToken, client))) {
        throw new HttpError(400, 'This mobile number is not OTP-verified (or the verification expired). Please verify it again.');
      }

      // If a vehicle from the fleet was selected, snapshot its details onto
      // the rental (so history stays accurate even if the vehicle record
      // changes later) and mark it Rented.
      const bike = { ...body.bike, odometerReading: checked.odometerReading };
      if (bike.vehicleId) {
        const vehicle = await vehiclesStore.getById(bike.vehicleId, client, { forUpdate: true });
        if (!vehicle) throw new HttpError(400, 'Selected vehicle was not found.');
        if (vehicle.status !== 'Available') throw new HttpError(400, `${vehicle.registrationNo} is not currently available.`);
        bike.vehicleId = vehicle.id;
        bike.registrationNo = vehicle.registrationNo;
        bike.makeModel = vehicle.makeModel;
        bike.colour = vehicle.colour;
        bike.type = vehicle.type;
      }

      const created = await store.create({
        firstParty: body.firstParty,
        secondParty,
        bike,
        terms: checked.terms,
        delivery: body.delivery,
        signing: body.signing,
        witnesses: body.witnesses,
        status: 'active',
      }, client);

      if (bike.vehicleId) await vehiclesStore.updateStatus(bike.vehicleId, 'Rented', client);

      ensureDirs();
      const signatures = {
        firstPartyImagePath: saveSignature(created.id, 'first', body.signatures && body.signatures.firstPartyImage),
        secondPartyImagePath: saveSignature(created.id, 'second', body.signatures && body.signatures.secondPartyImage),
      };
      // Per-rental copy keeps each agreement's photo fixed; the customer
      // record holds the latest photo shown on the customer profile.
      const customerPhotoPath = saveCustomerPhoto(created.id, body.customerPhoto);
      const withFiles = { ...created, signatures, customerPhotoPath };

      const pdfPath = path.join(PDFS_DIR, `contract-${created.id}.pdf`);
      await generateContractPdf(withFiles, pdfPath);
      // Stored under the legacy "proforma" field/file names so existing
      // records and links keep working; the document is the tax invoice.
      const proformaPdfPath = path.join(PDFS_DIR, `proforma-${created.id}.pdf`);
      await generateTaxInvoicePdf(withFiles, proformaPdfPath);

      return store.updateRecord(created.id, { pdfPath, proformaPdfPath, signatures, customerPhotoPath }, client);
    });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    return res.status(500).json({ error: 'Failed to save rental agreement' });
  }

  // After commit: these must not undo a saved rental if they fail.
  await customersStore.setPhoto(secondParty.mobile, body.customerPhoto)
    .catch((err) => console.error('Saving customer profile photo failed:', err.message));
  // Fire-and-forget: the admin gets the saved rental immediately; the
  // success screen polls GET /:id/whatsapp for the result.
  dispatchWhatsApp(record.id);

  res.json({
    ok: true,
    id: record.id,
    serialNo: record.serialNo,
    pdfUrl: `/api/rentals/pdf/${record.token}`,
    proformaPdfUrl: `/api/rentals/proforma-pdf/${record.token}`,
  });
});

router.get('/:id/whatsapp', requireAuth, async (req, res) => {
  const rental = await store.getById(req.params.id);
  if (!rental) return res.status(404).json({ error: 'Rental not found' });
  res.json({ whatsapp: rental.whatsapp || null });
});

// Manual resend (e.g. after fixing credentials or a wrong number).
router.post('/:id/whatsapp', requireAuth, async (req, res) => {
  const rental = await store.getById(req.params.id);
  if (!rental) return res.status(404).json({ error: 'Rental not found' });
  const wa = rental.whatsapp;
  // A "sending" older than 2 minutes means the process died mid-send.
  if (wa && wa.status === 'sending' && Date.now() - new Date(wa.updatedAt).getTime() < 2 * 60 * 1000) {
    return res.status(409).json({ error: 'A WhatsApp send is already in progress.' });
  }
  res.json({ whatsapp: await dispatchWhatsApp(rental.id) });
});

router.post('/:id/return', requireAuth, async (req, res) => {
  const body = req.body || {};
  if (!body.date || !body.time) {
    return res.status(400).json({ error: 'Actual return date and time are required.' });
  }
  const businessGstin = (await settingsStore.getBusiness()).gstin;

  let result;
  try {
    // One transaction: rental closed + vehicle freed + invoices generated together.
    result = await db.withTransaction(async (client) => {
      // Lock the rental so a double-click can't return it twice.
      await client.query('SELECT id FROM rentals WHERE id = $1 FOR UPDATE', [Number(req.params.id) || 0]);
      const rental = await store.getById(req.params.id, client);
      if (!rental) throw new HttpError(404, 'Rental not found');
      if (rental.status === 'returned') throw new HttpError(400, 'This rental has already been returned.');

      const { values, error } = validateReturnInput(rental, body);
      if (error) throw new HttpError(400, error);

      const settlement = computeSettlement(rental, {
        date: body.date,
        time: body.time,
        lateCharges: values.lateCharges,
        damageCharges: values.damageCharges,
        fuelCharges: values.fuelCharges,
        otherCharges: values.otherCharges,
        adjustDuesFromDeposit: body.adjustDuesFromDeposit,
      }, businessGstin);

      const actualReturn = {
        date: body.date,
        time: body.time,
        odometerReading: values.odometerReading,
        fuelLevelIn: body.fuelLevelIn || '',
        condition: body.condition || '',
        damageCharges: settlement.damageCharges,
        fuelCharges: settlement.fuelCharges,
        otherCharges: settlement.otherCharges,
        lateCharges: settlement.lateReturn,
        settlementMode: values.settlementMode,
        remarks: body.remarks || body.notes || '',
        settlement,
      };

      ensureDirs();
      const pdfPath = path.join(PDFS_DIR, `return-${rental.id}.pdf`);
      const updatedRental = { ...rental, actualReturn };
      await generateReturnInvoicePdf(updatedRental, settlement, pdfPath);

      // Regenerate the same tax invoice in place (same file, same invoice
      // number) so it now also shows the actual return date - no second
      // invoice identity is created for this.
      const proformaPdfPath = rental.proformaPdfPath || path.join(PDFS_DIR, `proforma-${rental.id}.pdf`);
      await generateTaxInvoicePdf(updatedRental, proformaPdfPath);

      await store.updateRecord(rental.id, { status: 'returned', actualReturn, returnPdfPath: pdfPath, proformaPdfPath }, client);
      // Free the vehicle and carry the return reading onto the fleet record
      // (never lowering it).
      if (rental.bike && rental.bike.vehicleId) {
        const vehicle = await vehiclesStore.getById(rental.bike.vehicleId, client, { forUpdate: true });
        if (vehicle) {
          const patch = { status: 'Available' };
          if (values.odometerReading !== null) {
            patch.odometerReading = Math.max(vehicle.odometerReading || 0, values.odometerReading);
          }
          await vehiclesStore.update(vehicle.id, patch, client);
        }
      }
      return { rentalId: rental.id, settlement };
    });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    return res.status(500).json({ error: 'Failed to complete return / generate invoice' });
  }

  res.json({ ok: true, settlement: result.settlement, pdfUrl: `/api/rentals/${result.rentalId}/return-pdf` });
});

router.get('/:id/return-pdf', requireAuth, async (req, res) => {
  const record = await store.getById(req.params.id);
  if (!record || !fileExists(record.returnPdfPath)) {
    return res.status(404).send('Return invoice not found');
  }
  res.sendFile(path.resolve(record.returnPdfPath));
});

router.post('/:id/documents', requireAuth, async (req, res) => {
  const rental = await store.getById(req.params.id);
  if (!rental) return res.status(404).json({ error: 'Rental not found' });

  const { fileName, dataUrl } = req.body || {};
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) {
    return res.status(400).json({ error: 'Please upload a valid image file.' });
  }
  const mimeType = match[1].toLowerCase();
  const ext = IMAGE_MIME_EXT[mimeType];
  if (!ext) {
    return res.status(400).json({ error: 'Unsupported image format. Please upload a JPG, PNG, WEBP, or GIF.' });
  }

  ensureDirs();
  const docId = crypto.randomBytes(8).toString('hex');
  const storedFile = `${rental.id}-${docId}.${ext}`;
  fs.writeFileSync(path.join(DOCS_DIR, storedFile), Buffer.from(match[2], 'base64'));

  const doc = {
    id: docId,
    fileName: (fileName && String(fileName).trim()) || `document.${ext}`,
    mimeType,
    storedFile,
    uploadedAt: new Date().toISOString(),
  };
  await store.addDocument(rental.id, doc);

  res.json({ ok: true, document: documentToJson(rental.id, doc) });
});

router.get('/:id/documents', requireAuth, async (req, res) => {
  const rental = await store.getById(req.params.id);
  if (!rental) return res.status(404).json({ error: 'Rental not found' });
  const documents = (rental.documents || []).map((d) => documentToJson(rental.id, d));
  res.json({ documents });
});

router.get('/:id/documents/:docId', requireAuth, async (req, res) => {
  const rental = await store.getById(req.params.id);
  const doc = rental && (rental.documents || []).find((d) => d.id === req.params.docId);
  if (!doc) return res.status(404).send('Document not found');
  const filePath = path.join(DOCS_DIR, doc.storedFile);
  if (!fs.existsSync(filePath)) return res.status(404).send('Document not found');
  res.sendFile(path.resolve(filePath));
});

router.get('/pdf/:token', async (req, res) => {
  const record = await store.getByToken(req.params.token);
  if (!record || !fileExists(record.pdfPath)) {
    return res.status(404).send('Contract not found');
  }
  res.sendFile(path.resolve(record.pdfPath));
});

router.get('/proforma-pdf/:token', async (req, res) => {
  const record = await store.getByToken(req.params.token);
  if (!record || !fileExists(record.proformaPdfPath)) {
    return res.status(404).send('Tax invoice not found');
  }
  res.sendFile(path.resolve(record.proformaPdfPath));
});

router.get('/:id/proforma-pdf', requireAuth, async (req, res) => {
  const record = await store.getById(req.params.id);
  if (!record || !fileExists(record.proformaPdfPath)) {
    return res.status(404).send('Tax invoice not found');
  }
  res.sendFile(path.resolve(record.proformaPdfPath));
});

module.exports = router;
