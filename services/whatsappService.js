// WhatsApp Cloud API (Meta) - sends the rental agreement and tax invoice to
// the customer when a rental is saved.
//
// Business-initiated WhatsApp messages must use a template pre-approved by
// Meta. Both documents are merged into ONE PDF and sent in ONE message, using
// a template (WHATSAPP_TEMPLATE_NAME) with a DOCUMENT header and two body
// variables:
//
//   Header: Document (the combined PDF)
//   Body:   {{1}} = customer name, {{2}} = agreement number (e.g. RNT-12)
//
// The full template text is in the README ("WhatsApp setup").
//
// The PDF is uploaded to WhatsApp's media store first (so it doesn't need to
// be publicly reachable), then referenced by media id in the message.
//
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');

const API_VERSION = process.env.WHATSAPP_API_VERSION || 'v21.0';
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const TEMPLATE_NAME = process.env.WHATSAPP_TEMPLATE_NAME || 'rental_document';
const TEMPLATE_LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'en';
const COUNTRY_CODE = process.env.WHATSAPP_COUNTRY_CODE || '91';

const DEV_MODE = !(ACCESS_TOKEN && PHONE_NUMBER_ID);
// Overridable only so the integration can be tested against a local mock.
const GRAPH = `${process.env.WHATSAPP_GRAPH_BASE_URL || 'https://graph.facebook.com'}/${API_VERSION}`;
const REQUEST_TIMEOUT_MS = 30000;

function graphError(json, fallback) {
  const e = (json && json.error) || {};
  return e.error_user_msg || e.message || fallback;
}

// Rental agreement pages followed by tax invoice pages, as one PDF.
async function combinePdfs(filePaths) {
  const combined = await PDFDocument.create();
  for (const filePath of filePaths) {
    const source = await PDFDocument.load(fs.readFileSync(filePath));
    const pages = await combined.copyPages(source, source.getPageIndices());
    pages.forEach((page) => combined.addPage(page));
  }
  return Buffer.from(await combined.save());
}

async function uploadPdf(pdfBuffer, fileName) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), fileName);

  const res = await fetch(`${GRAPH}/${PHONE_NUMBER_ID}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    body: form,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.id) throw new Error(graphError(json, `Uploading ${fileName} to WhatsApp failed.`));
  return json.id;
}

async function sendDocumentTemplate(to, mediaId, fileName, bodyParams) {
  const res = await fetch(`${GRAPH}/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: TEMPLATE_NAME,
        language: { code: TEMPLATE_LANG },
        components: [
          { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: fileName } }] },
          { type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text: String(text) })) },
        ],
      },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  const messageId = json.messages && json.messages[0] && json.messages[0].id;
  if (!res.ok || !messageId) throw new Error(graphError(json, 'WhatsApp rejected the message.'));
  return messageId;
}

// Sends the combined PDF. Returns { devMode, to, messages: [{ doc, messageId }] };
// throws on failure (the caller records it on the rental).
async function sendRentalDocuments(rental) {
  const mobile = String((rental.secondParty && rental.secondParty.mobile) || '').replace(/\D/g, '');
  if (!/^\d{10}$/.test(mobile)) throw new Error('Customer mobile number is not a valid 10-digit number.');
  const to = `${COUNTRY_CODE}${mobile}`;
  const customerName = (rental.secondParty && rental.secondParty.name) || 'Customer';
  const agreementNo = `RNT-${rental.serialNo}`;

  const docs = [
    { doc: 'Rental Agreement', filePath: rental.pdfPath },
    { doc: 'Tax Invoice', filePath: rental.proformaPdfPath },
  ];
  docs.forEach((d) => {
    if (!d.filePath || !fs.existsSync(d.filePath)) throw new Error(`${d.doc} PDF not found.`);
  });
  const fileName = `Sasta-Safar-${agreementNo}-Agreement-and-Invoice.pdf`;
  const label = 'Rental Agreement + Tax Invoice';

  if (DEV_MODE) {
    console.log(`[DEV MODE] WhatsApp to +${to}: ${fileName} (${docs.map((d) => path.basename(d.filePath)).join(' + ')}) - WhatsApp credentials not configured, nothing sent.`);
    return { devMode: true, to, messages: [] };
  }

  const pdf = await combinePdfs(docs.map((d) => d.filePath));
  const mediaId = await uploadPdf(pdf, fileName);
  const messageId = await sendDocumentTemplate(to, mediaId, fileName, [customerName, agreementNo]);
  return { devMode: false, to, messages: [{ doc: label, messageId }] };
}

// ---------- OTP (customer mobile verification) ----------
//
// Uses an AUTHENTICATION-category template (WHATSAPP_OTP_TEMPLATE_NAME) with
// a "Copy code" button. Meta writes the body itself:
//   "{{1}} is your verification code." (+ optional security/expiry lines)
// The code fills both the body variable and the button.
const OTP_TEMPLATE_NAME = process.env.WHATSAPP_OTP_TEMPLATE_NAME || 'otp_verification';
const OTP_TEMPLATE_LANG = process.env.WHATSAPP_OTP_TEMPLATE_LANG || TEMPLATE_LANG;

// Customer OTP verification is OFF unless WHATSAPP_OTP_ENABLED=true. While
// off, the New Rental form skips the OTP step and rentals are saved without
// one. Turn it on once the otp_verification template is approved by Meta.
const OTP_ENABLED = String(process.env.WHATSAPP_OTP_ENABLED || '').trim().toLowerCase() === 'true';

// Returns { devMode }. In dev mode nothing is sent (the caller shows the code
// on screen); otherwise throws if WhatsApp rejects the message.
async function sendOtp(mobile, code) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (!/^\d{10}$/.test(digits)) throw new Error('Enter a valid 10-digit mobile number.');
  const to = `${COUNTRY_CODE}${digits}`;

  if (DEV_MODE) {
    console.log(`[DEV MODE] WhatsApp OTP for +${to}: ${code} - WhatsApp credentials not configured, nothing sent.`);
    return { devMode: true };
  }

  const res = await fetch(`${GRAPH}/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: OTP_TEMPLATE_NAME,
        language: { code: OTP_TEMPLATE_LANG },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ],
      },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  const messageId = json.messages && json.messages[0] && json.messages[0].id;
  if (!res.ok || !messageId) throw new Error(graphError(json, 'WhatsApp could not send the OTP.'));
  return { devMode: false, messageId };
}

module.exports = { sendRentalDocuments, sendOtp, combinePdfs, DEV_MODE, OTP_ENABLED };
