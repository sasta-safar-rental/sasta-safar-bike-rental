// WhatsApp Cloud API (Meta) - sends the rental agreement and tax invoice
// PDFs to the customer when a rental is saved.
//
// Business-initiated WhatsApp messages must use a template pre-approved by
// Meta. We use ONE template (WHATSAPP_TEMPLATE_NAME) with a DOCUMENT header
// and three body variables, and send it twice - once per PDF:
//
//   Header: Document
//   Body:   Dear {{1}}, please find attached your {{2}} for rental
//           agreement no. {{3}} with Sasta Safar Bike Rental. Thank you!
//
// The PDFs are uploaded to WhatsApp's media store first (so they don't need
// to be publicly reachable), then referenced by media id in the message.
//
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
const fs = require('fs');
const path = require('path');

const API_VERSION = process.env.WHATSAPP_API_VERSION || 'v21.0';
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const TEMPLATE_NAME = process.env.WHATSAPP_TEMPLATE_NAME || 'rental_documents';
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

async function uploadPdf(filePath, fileName) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([fs.readFileSync(filePath)], { type: 'application/pdf' }), fileName);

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

// Sends both PDFs. Returns { devMode, to, messages: [{ doc, messageId }] };
// throws on the first failure (the caller records it on the rental).
async function sendRentalDocuments(rental) {
  const mobile = String((rental.secondParty && rental.secondParty.mobile) || '').replace(/\D/g, '');
  if (!/^\d{10}$/.test(mobile)) throw new Error('Customer mobile number is not a valid 10-digit number.');
  const to = `${COUNTRY_CODE}${mobile}`;
  const customerName = (rental.secondParty && rental.secondParty.name) || 'Customer';

  const docs = [
    { doc: 'Rental Agreement', filePath: rental.pdfPath, fileName: `Rental-Agreement-${rental.serialNo}.pdf` },
    { doc: 'Tax Invoice', filePath: rental.proformaPdfPath, fileName: `Tax-Invoice-INV-RNT-${rental.serialNo}.pdf` },
  ];
  docs.forEach((d) => {
    if (!d.filePath || !fs.existsSync(d.filePath)) throw new Error(`${d.doc} PDF not found.`);
  });

  if (DEV_MODE) {
    console.log(`[DEV MODE] WhatsApp to +${to}: ${docs.map((d) => `${d.doc} (${path.basename(d.filePath)})`).join(', ')} - WhatsApp credentials not configured, nothing sent.`);
    return { devMode: true, to, messages: [] };
  }

  const messages = [];
  for (const d of docs) {
    const mediaId = await uploadPdf(d.filePath, d.fileName);
    const messageId = await sendDocumentTemplate(to, mediaId, d.fileName, [customerName, d.doc, rental.serialNo]);
    messages.push({ doc: d.doc, messageId });
  }
  return { devMode: false, to, messages };
}

module.exports = { sendRentalDocuments, DEV_MODE };
