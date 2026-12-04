function formatDateDisplay(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function formatTimeDisplay(t) {
  if (!t) return '';
  const [hStr, m] = t.split(':');
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}
function computeDurationDays(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const from = new Date(fromIso + 'T00:00:00');
  const to = new Date(toIso + 'T00:00:00');
  const diff = Math.round((to - from) / (1000 * 60 * 60 * 24));
  return diff < 0 ? 0 : Math.max(1, diff);
}
function currentTimeValue() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

let pendingMobile = null;
let verifiedMobile = null;
let verificationToken = null;
let availableVehiclesCache = [];
let sigFirst, sigSecond;
let currentRentalId = null;
let customerPhotoDataUrl = null;

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

// Customer photo is uploaded from a file/gallery (no direct camera capture).
// It is saved on the rental (for the agreement) and on the customer profile.
async function onPhotoSelected(e) {
  const input = e.target;
  const file = input.files && input.files[0];
  input.value = ''; // allow re-selecting the same file after a failure
  if (!file) return;

  const status = $('spPhotoStatus');
  status.textContent = 'Processing photo…';
  try {
    // 600px JPEG - small request, and a format PDFKit can embed.
    customerPhotoDataUrl = await imageFileToJpegDataUrl(file, 600, 0.85);
    $('spPhotoPreview').src = customerPhotoDataUrl;
    $('spPhotoPreview').hidden = false;
    status.textContent = '✓ Photo added';
  } catch (err) {
    status.textContent = '';
    showMsg(err.message, 'error');
  }
}

function onPartyGstToggle() {
  $('partyGstFields').hidden = !$('partyGstToggle').checked;
}

async function loadSignatoryDefault() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const name = data.business && data.business.authorizedSignatory;
    if (name) $('fpSignatoryName').value = name;
  } catch (err) {
    // Non-critical - keep the HTML default.
  }
}

const $ = (id) => document.getElementById(id);

function showMsg(text, type) {
  $('rentalMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function showOtpMsg(html, type) {
  $('otpMsg').innerHTML = `<div class="msg ${type}">${html}</div>`;
}

// ---------- Vehicle select ----------

async function loadVehiclesDropdown() {
  try {
    const res = await fetch('/api/vehicles');
    const data = await res.json();
    availableVehiclesCache = (data.vehicles || []).filter((v) => v.status === 'Available');
    const select = $('vehicleSelect');
    const current = select.value;
    select.innerHTML = '<option value="">Choose an available vehicle…</option>' +
      availableVehiclesCache.map((v) => `<option value="${v.id}">${escapeHtml(v.registrationNo)} - ${escapeHtml(v.makeModel)}${v.colour ? ' (' + escapeHtml(v.colour) + ')' : ''}</option>`).join('');
    if (current && availableVehiclesCache.some((v) => String(v.id) === current)) {
      select.value = current;
    }
  } catch (err) {
    console.error(err);
  }
}

function onVehicleSelected() {
  const id = Number($('vehicleSelect').value);
  const vehicle = availableVehiclesCache.find((v) => v.id === id);
  $('bkRegNo').value = vehicle ? vehicle.registrationNo : '';
  $('bkMakeModel').value = vehicle ? vehicle.makeModel : '';
  $('bkColour').value = vehicle ? (vehicle.colour || '') : '';
  if (!vehicle) return;

  // Pre-fill rates from the vehicle's own fleet record (still editable)
  // instead of a hardcoded default.
  if (vehicle.ratePerDay) $('rentalChargesPerDay').value = vehicle.ratePerDay;
  if (vehicle.securityDeposit) $('securityDeposit').value = vehicle.securityDeposit;
  if (vehicle.odometerReading) $('bkOdometer').value = vehicle.odometerReading;
  recomputeAll();
}

async function addVehicleHandler() {
  const registrationNo = $('newVehRegNo').value.trim();
  const make = $('newVehMake').value.trim();
  const model = $('newVehModel').value.trim();
  const type = $('newVehType').value;
  const colour = $('newVehColour').value.trim();
  if (!registrationNo || !make || !model) {
    showMsg('Registration No., Make and Model are required to add a vehicle.', 'error');
    return;
  }
  try {
    const res = await fetch('/api/vehicles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationNo, make, model, type, colour }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add vehicle');

    await loadVehiclesDropdown();
    $('vehicleSelect').value = String(data.vehicle.id);
    onVehicleSelected();
    $('addVehicleRow').style.display = 'none';
    $('newVehRegNo').value = '';
    $('newVehMake').value = '';
    $('newVehModel').value = '';
    $('newVehColour').value = '';
  } catch (err) {
    showMsg(err.message, 'error');
  }
}

// ---------- Inline OTP verification ----------

async function sendOtp() {
  const mobile = $('spMobile').value.trim();
  if (!/^[6-9]\d{9}$/.test(mobile)) {
    showOtpMsg('Enter a valid 10-digit mobile number.', 'error');
    return;
  }
  const btn = $('sendOtpBtn');
  const resendBtn = $('resendOtpBtn');
  btn.disabled = true;
  if (resendBtn) resendBtn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Sending…';

  try {
    const res = await fetch('/api/otp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to send OTP');

    pendingMobile = mobile;
    $('otpEntryRow').style.display = 'flex';
    $('otpInput').value = '';
    $('otpInput').focus();
    if (data.devMode) {
      showOtpMsg(`Dev Mode — WhatsApp is not set up, so the OTP is shown here instead of being sent. OTP: <strong>${escapeHtml(data.devOtp)}</strong>`, 'error');
    } else {
      showOtpMsg(`OTP sent on WhatsApp to +91 ${escapeHtml(mobile)}. It is valid for ${escapeHtml(data.expiresInMinutes || 5)} minutes.`, 'success');
    }
  } catch (err) {
    showOtpMsg(escapeHtml(err.message), 'error');
  } finally {
    btn.disabled = false;
    if (resendBtn) resendBtn.disabled = false;
    btn.textContent = label;
  }
}

async function verifyOtpHandler() {
  const otp = $('otpInput').value.trim();
  if (!otp) { showOtpMsg('Enter the OTP.', 'error'); return; }

  const btn = $('verifyOtpBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/api/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: pendingMobile, otp }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Invalid OTP');

    verifiedMobile = pendingMobile;
    verificationToken = data.verificationToken;

    $('spMobile').value = verifiedMobile;
    $('spMobile').readOnly = true;
    $('otpEntryRow').style.display = 'none';
    $('sendOtpBtn').style.display = 'none';
    $('verifiedBadgeWrap').style.display = 'block';
    $('otpMsg').innerHTML = '';
    $('lockedRest').classList.add('unlocked');
  } catch (err) {
    showOtpMsg(escapeHtml(err.message), 'error');
  } finally {
    btn.disabled = false;
  }
}

// While OTP verification is turned off (WHATSAPP_OTP_ENABLED unset on the
// server) the OTP controls are hidden and the rest of the form is unlocked.
let otpEnabled = true;

async function loadOtpStatus() {
  try {
    const res = await fetch('/api/otp/status');
    const data = await res.json();
    otpEnabled = !!(res.ok && data.enabled);
  } catch (err) {
    otpEnabled = true; // fail safe: keep the OTP step
  }
  if (!otpEnabled) {
    $('sendOtpBtn').style.display = 'none';
    $('otpEntryRow').style.display = 'none';
    $('verifiedBadgeWrap').style.display = 'none';
    $('otpMsg').innerHTML = '';
    $('lockedRest').classList.add('unlocked');
  }
}

function resetVerification() {
  verifiedMobile = null;
  verificationToken = null;
  pendingMobile = null;
  $('spMobile').readOnly = false;
  $('spMobile').value = '';
  $('sendOtpBtn').style.display = 'inline-block';
  $('verifiedBadgeWrap').style.display = 'none';
  $('otpEntryRow').style.display = 'none';
  $('otpMsg').innerHTML = '';
  $('lockedRest').classList.remove('unlocked');
}

// ---------- Rental terms live calculation ----------

function recomputeAll() {
  const duration = computeDurationDays($('startDate').value, $('returnDate').value);
  $('durationDisplay').value = duration ? `${duration} day${duration > 1 ? 's' : ''}` : '';

  const rate = Number($('rentalChargesPerDay').value) || 0;
  const deposit = Number($('securityDeposit').value) || 0;
  const totalRental = rate * (duration || 0);
  const totalAmount = totalRental + deposit;

  $('summaryTotalRental').textContent = `Rs. ${totalRental}`;
  $('summaryDeposit').textContent = `Rs. ${deposit}`;
  $('summaryTotalAmount').textContent = `Rs. ${totalAmount}`;
}

// ---------- Submit ----------

async function submitRental(openPdf) {
  const customerMobile = otpEnabled ? verifiedMobile : $('spMobile').value.trim();
  if (otpEnabled && !verificationToken) {
    showMsg("Please verify the customer's mobile number first.", 'error');
    return;
  }
  if (!/^[6-9]\d{9}$/.test(customerMobile || '')) {
    showMsg('Enter a valid 10-digit mobile number.', 'error');
    return;
  }
  const vehicleId = $('vehicleSelect').value;
  if (!vehicleId) {
    showMsg('Please select a vehicle.', 'error');
    return;
  }
  const duration = computeDurationDays($('startDate').value, $('returnDate').value);
  if (duration <= 0) {
    showMsg('Expected Return must be on or after Rental Start.', 'error');
    return;
  }
  const rate = Number($('rentalChargesPerDay').value) || 0;
  const deposit = Number($('securityDeposit').value) || 0;
  const hasPartyGst = $('partyGstToggle').checked;
  const gstin = hasPartyGst ? $('gstPartyGstin').value.trim().toUpperCase() : '';
  const gstPartyName = hasPartyGst ? $('gstPartyName').value.trim() : '';
  const gstPartyAddress = hasPartyGst ? $('gstPartyAddress').value.trim() : '';

  const requiredChecks = [
    [$('spName').value.trim(), 'Customer Name is required.'],
    [$('spAddress').value.trim(), 'Permanent Address is required.'],
    [$('spIdNo').value.trim(), 'Aadhaar / ID No. is required.'],
    [$('spDlNo').value.trim(), 'Driving Licence No. is required.'],
    [customerPhotoDataUrl, 'Customer Photo is required.'],
    [!hasPartyGst || gstPartyName, 'Party Name is required for a B2B deal.'],
    [!hasPartyGst || gstPartyAddress, 'Party Address is required for a B2B deal.'],
    [!hasPartyGst || GSTIN_PATTERN.test(gstin), 'Party GSTIN Number is not valid (15 characters, e.g. 07ABCDE1234F1Z5).'],
    [rate > 0, 'Rental Charges / Day must be greater than 0.'],
  ];
  for (const [ok, msg] of requiredChecks) {
    if (!ok) { showMsg(msg, 'error'); return; }
  }

  const totalRentalCharges = rate * duration;
  const totalAmount = totalRentalCharges + deposit;
  const paymentBtn = document.querySelector('#paymentModeGroup .toggle-btn.selected');
  const nowTime = currentTimeValue();
  const todayIso = localIsoDate();

  const payload = {
    firstParty: { signatoryName: $('fpSignatoryName').value.trim() },
    secondParty: {
      name: $('spName').value.trim(),
      guardianName: $('spGuardianName').value.trim(),
      mobile: customerMobile,
      address: $('spAddress').value.trim(),
      idNo: $('spIdNo').value.trim(),
      dlNo: $('spDlNo').value.trim(),
      licenceValidTill: formatDateDisplay($('spLicenceValidTill').value),
      gstin,
      gstPartyName,
      gstPartyAddress,
    },
    customerPhoto: customerPhotoDataUrl,
    bike: {
      vehicleId: Number(vehicleId),
      registrationNo: $('bkRegNo').value,
      makeModel: $('bkMakeModel').value,
      colour: $('bkColour').value,
      odometerReading: $('bkOdometer').value ? Number($('bkOdometer').value) : null,
      condition: $('bkCondition').value,
    },
    terms: {
      startDate: formatDateDisplay($('startDate').value),
      startTime: formatTimeDisplay($('startTime').value),
      returnDate: formatDateDisplay($('returnDate').value),
      returnTime: formatTimeDisplay($('returnTime').value),
      duration: `${duration} day${duration > 1 ? 's' : ''}`,
      rentalChargesPerDay: rate,
      totalRentalCharges,
      securityDeposit: deposit,
      totalAmount,
      paymentMode: paymentBtn ? paymentBtn.dataset.mode : 'Cash',
    },
    delivery: {
      date: formatDateDisplay($('startDate').value),
      time: formatTimeDisplay($('startTime').value),
      place: 'Sasta Safar Bike Rental',
    },
    signing: {
      date: formatDateDisplay(todayIso),
      time: formatTimeDisplay(nowTime),
    },
    witnesses: {
      name1: $('witness1Name').value.trim(),
      mobile1: $('witness1Mobile').value.trim(),
      name2: $('witness2Name').value.trim(),
      mobile2: $('witness2Mobile').value.trim(),
    },
    signatures: {
      firstPartyImage: sigFirst.isEmpty() ? null : sigFirst.toDataUrl(),
      secondPartyImage: sigSecond.isEmpty() ? null : sigSecond.toDataUrl(),
    },
    verificationToken: otpEnabled ? verificationToken : undefined,
  };

  const btn = openPdf ? $('generateAgreementBtn') : $('saveRentalBtn');
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Saving…';

  try {
    const res = await fetch('/api/rentals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save rental');

    $('rentalForm').style.display = 'none';
    $('successPanel').style.display = 'block';
    $('successSerial').textContent = data.serialNo;
    $('downloadPdfLink').href = data.pdfUrl;
    $('downloadProformaLink').href = data.proformaPdfUrl;

    currentRentalId = data.id;
    renderWhatsAppStatus(null);
    pollWhatsAppStatus(data.id);
    $('docsContainer').innerHTML = '';
    $('docUploadStatus').textContent = '';

    if (openPdf) window.open(data.pdfUrl, '_blank');
  } catch (err) {
    showMsg(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ---------- WhatsApp delivery status (success screen) ----------

let waPollTimer = null;

function renderWhatsAppStatus(wa) {
  const box = $('waStatus');
  const text = $('waStatusText');
  const resend = $('waResendBtn');
  const status = wa ? wa.status : 'sending';
  box.className = `wa-status ${status}`;
  resend.hidden = status === 'sending';
  resend.textContent = status === 'sent' ? 'Send again' : 'Resend on WhatsApp';

  if (status === 'sending') {
    text.textContent = 'Sending agreement & tax invoice on WhatsApp…';
  } else if (status === 'sent') {
    text.textContent = `✓ Agreement & tax invoice sent on WhatsApp to +${wa.to}.`;
  } else if (status === 'dev-mode') {
    text.textContent = 'WhatsApp is not set up yet (dev mode) - documents were not sent. Add the WhatsApp API keys to enable it.';
  } else {
    text.textContent = `WhatsApp sending failed: ${(wa && wa.error) || 'unknown error'}`;
  }
  return status;
}

// Sending (merge PDFs, upload, send) takes a few seconds; poll until it settles.
function pollWhatsAppStatus(rentalId, attempt = 0) {
  clearTimeout(waPollTimer);
  waPollTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/rentals/${rentalId}/whatsapp`);
      const data = await res.json();
      const status = renderWhatsAppStatus(data.whatsapp);
      if (status === 'sending' && attempt < 30) pollWhatsAppStatus(rentalId, attempt + 1);
    } catch (err) {
      if (attempt < 30) pollWhatsAppStatus(rentalId, attempt + 1);
    }
  }, 2000);
}

async function resendWhatsApp() {
  if (!currentRentalId) return;
  const btn = $('waResendBtn');
  btn.disabled = true;
  renderWhatsAppStatus({ status: 'sending' });
  try {
    const res = await fetch(`/api/rentals/${currentRentalId}/whatsapp`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to resend');
    renderWhatsAppStatus(data.whatsapp);
  } catch (err) {
    renderWhatsAppStatus({ status: 'failed', error: err.message });
  } finally {
    btn.disabled = false;
  }
}

// ---------- Init ----------

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  const today = localIsoDate();
  const now = currentTimeValue();
  $('startDate').value = today;
  $('startTime').value = now;
  $('returnDate').value = today;
  $('returnTime').value = now;

  loadOtpStatus();
  loadVehiclesDropdown();
  loadSignatoryDefault();
  $('spPhotoFile').addEventListener('change', onPhotoSelected);
  $('partyGstToggle').addEventListener('change', onPartyGstToggle);

  sigFirst = initSignaturePad($('sigFirst'), $('clearSigFirst'));
  sigSecond = initSignaturePad($('sigSecond'), $('clearSigSecond'));

  $('sendOtpBtn').addEventListener('click', sendOtp);
  $('resendOtpBtn').addEventListener('click', sendOtp);
  $('verifyOtpBtn').addEventListener('click', verifyOtpHandler);
  $('changeNumberLink').addEventListener('click', (e) => { e.preventDefault(); resetVerification(); });

  $('vehicleSelect').addEventListener('change', onVehicleSelected);
  $('addVehicleToggleBtn').addEventListener('click', () => {
    $('addVehicleRow').style.display = $('addVehicleRow').style.display === 'none' ? 'block' : 'none';
  });
  $('saveNewVehicleBtn').addEventListener('click', addVehicleHandler);

  $('startDate').addEventListener('change', recomputeAll);
  $('returnDate').addEventListener('change', recomputeAll);
  $('rentalChargesPerDay').addEventListener('input', recomputeAll);
  $('securityDeposit').addEventListener('input', recomputeAll);
  recomputeAll();

  document.querySelectorAll('#paymentModeGroup .toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#paymentModeGroup .toggle-btn').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
    });
  });

  $('resetBtn').addEventListener('click', () => window.location.reload());
  $('saveRentalBtn').addEventListener('click', () => submitRental(false));
  $('generateAgreementBtn').addEventListener('click', () => submitRental(true));
  $('newContractBtn').addEventListener('click', () => window.location.reload());
  $('waResendBtn').addEventListener('click', resendWhatsApp);

  $('docUploadBtn').addEventListener('click', async () => {
    const files = Array.from($('docFileInput').files || []);
    if (!currentRentalId || !files.length) return;
    const status = $('docUploadStatus');
    status.className = 'doc-upload-status';
    status.textContent = `Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`;
    try {
      for (const file of files) {
        await uploadRentalDocument(currentRentalId, file);
      }
      const docs = await fetchRentalDocuments(currentRentalId);
      $('docsContainer').innerHTML = renderDocumentsGrid(docs);
      $('docFileInput').value = '';
      status.textContent = 'Uploaded.';
    } catch (err) {
      status.classList.add('error');
      status.textContent = err.message;
    }
  });
});
