function renderPhoto(p) {
  const img = p.photoUrl
    ? `<a href="${escapeHtml(p.photoUrl)}" target="_blank" rel="noopener"><img id="customerPhotoImg" class="customer-photo" src="${escapeHtml(p.photoUrl)}" alt="${escapeHtml(p.name || 'Customer')} photo"></a>`
    : '<div id="customerPhotoImg" class="customer-photo customer-photo-empty">No photo</div>';
  const upload = p.canUploadPhoto ? `
    <label class="btn btn-secondary customer-photo-btn" for="customerPhotoInput">⬆️ ${p.photoUrl ? 'Change Photo' : 'Upload Photo'}</label>
    <input type="file" id="customerPhotoInput" accept="image/*" hidden>
    <div class="doc-upload-status" id="customerPhotoStatus"></div>
  ` : '';
  return `<div class="customer-photo-col">${img}${upload}</div>`;
}

function renderProfile(p) {
  return `
    <div class="customer-profile-row">
    ${renderPhoto(p)}
    <div class="grid cols-3">
      <div class="field"><label>Name</label><div>${escapeHtml(p.name || '-')}</div></div>
      <div class="field"><label>Mobile</label><div>${escapeHtml(p.mobile || '-')}</div></div>
      <div class="field"><label>Guardian Name</label><div>${escapeHtml(p.guardianName || '-')}</div></div>
      <div class="field"><label>Address</label><div>${escapeHtml(p.address || '-')}</div></div>
      <div class="field"><label>ID Proof No.</label><div>${escapeHtml(p.idNo || '-')}</div></div>
      <div class="field"><label>Driving Licence No.</label><div>${escapeHtml(p.dlNo || '-')}</div></div>
      <div class="field"><label>Licence Valid Till</label><div>${escapeHtml(p.licenceValidTill || '-')}</div></div>
      <div class="field"><label>Total Rentals</label><div>${p.rentalCount}</div></div>
    </div>
    </div>
  `;
}

async function onCustomerPhotoSelected(mobile, input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const status = document.getElementById('customerPhotoStatus');
  status.className = 'doc-upload-status';
  status.textContent = 'Uploading…';
  try {
    const dataUrl = await imageFileToJpegDataUrl(file, 600, 0.85);
    const res = await fetch(`/api/admin/customers/${encodeURIComponent(mobile)}/photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to upload photo');

    const current = document.getElementById('customerPhotoImg');
    const link = document.createElement('a');
    link.href = data.photoUrl;
    link.target = '_blank';
    link.rel = 'noopener';
    link.innerHTML = `<img id="customerPhotoImg" class="customer-photo" src="${escapeHtml(data.photoUrl)}" alt="Customer photo">`;
    (current.closest('a') || current).replaceWith(link);
    document.querySelector('.customer-photo-btn').textContent = '⬆️ Change Photo';
    status.textContent = 'Photo saved.';
  } catch (err) {
    status.classList.add('error');
    status.textContent = err.message;
  }
}

function renderRentalCard(r) {
  const docButtons = [
    r.agreementUrl ? `<a class="btn btn-secondary" target="_blank" rel="noopener" href="${r.agreementUrl}">📄 Agreement</a>` : '',
    r.proformaUrl ? `<a class="btn btn-secondary" target="_blank" rel="noopener" href="${r.proformaUrl}">🧾 Tax Invoice</a>` : '',
    r.returnInvoiceUrl ? `<a class="btn btn-secondary" target="_blank" rel="noopener" href="${r.returnInvoiceUrl}">✅ Return Invoice</a>` : '',
  ].filter(Boolean).join('');

  return `
    <div class="rental-doc-card" data-rental-id="${r.id}">
      <div class="rental-doc-card-top">
        <div>
          <strong>Agmt. No. ${r.serialNo}</strong> — ${escapeHtml(r.bikeMakeModel || '')} (${escapeHtml(r.bikeRegNo || '')})
          <div class="rental-doc-card-sub">${escapeHtml(r.startDate || '')} &rarr; ${escapeHtml(r.returnDate || '')} &middot; Rs. ${escapeHtml(r.totalAmount || 0)}</div>
        </div>
        <span class="status-pill ${r.status === 'returned' ? 'returned' : 'active'}">${r.status === 'returned' ? 'Returned' : 'Active'}</span>
      </div>

      <div class="doc-links-row">${docButtons || '<span class="hint">No generated documents.</span>'}</div>

      <div class="modal-section-label">Uploaded Documents</div>
      <div class="doc-upload-row">
        <input type="file" class="rental-doc-file-input" accept="image/*" multiple>
        <button type="button" class="btn btn-gold rental-doc-upload-btn">Upload</button>
        <span class="doc-upload-status"></span>
      </div>
      <div class="rental-docs-grid">${renderDocumentsGrid(r.documents)}</div>
    </div>
  `;
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  const mobile = new URLSearchParams(window.location.search).get('mobile');
  const profileBody = document.getElementById('profileBody');
  const rentalsContainer = document.getElementById('rentalsContainer');

  if (!mobile) {
    profileBody.innerHTML = '<p class="hint">No customer specified.</p>';
    rentalsContainer.innerHTML = '';
    return;
  }

  try {
    const res = await fetch(`/api/admin/customers/${encodeURIComponent(mobile)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Customer not found');

    document.querySelector('.dash-header h1').textContent = data.profile.name || 'Customer Profile';
    profileBody.innerHTML = renderProfile(data.profile);
    const photoInput = document.getElementById('customerPhotoInput');
    if (photoInput) photoInput.addEventListener('change', () => onCustomerPhotoSelected(mobile, photoInput));
    rentalsContainer.innerHTML = data.rentals.map(renderRentalCard).join('') || '<p class="hint">No rentals yet.</p>';
  } catch (err) {
    profileBody.innerHTML = `<p class="hint">${escapeHtml(err.message)}</p>`;
    rentalsContainer.innerHTML = '';
    return;
  }

  rentalsContainer.addEventListener('click', async (e) => {
    const btn = e.target.closest('.rental-doc-upload-btn');
    if (!btn) return;
    const card = btn.closest('.rental-doc-card');
    const rentalId = card.dataset.rentalId;
    const fileInput = card.querySelector('.rental-doc-file-input');
    const files = Array.from(fileInput.files || []);
    if (!files.length) return;

    const status = card.querySelector('.doc-upload-status');
    status.className = 'doc-upload-status';
    status.textContent = `Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`;
    try {
      for (const file of files) {
        await uploadRentalDocument(rentalId, file);
      }
      const docs = await fetchRentalDocuments(rentalId);
      card.querySelector('.rental-docs-grid').innerHTML = renderDocumentsGrid(docs);
      fileInput.value = '';
      status.textContent = 'Uploaded.';
    } catch (err) {
      status.classList.add('error');
      status.textContent = err.message;
    }
  });
});
