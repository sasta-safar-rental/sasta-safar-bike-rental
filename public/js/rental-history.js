let allRentals = [];

function parseDisplayDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const dateMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(dateStr).trim());
  if (!dateMatch) return null;
  const [, dd, mm, yyyy] = dateMatch;
  const timeMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(timeStr).trim());
  if (!timeMatch) return null;
  let [, hh, min, ampm] = timeMatch;
  hh = parseInt(hh, 10);
  min = parseInt(min, 10);
  if (/pm/i.test(ampm) && hh !== 12) hh += 12;
  if (/am/i.test(ampm) && hh === 12) hh = 0;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), hh, min, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function actualReturnCell(r) {
  if (r.status !== 'returned' || !r.actualReturnDate) return '-';
  const expected = parseDisplayDateTime(r.returnDate, r.returnTime);
  const actual = parseDisplayDateTime(r.actualReturnDate, r.actualReturnTime);
  const isLate = expected && actual && actual > expected;
  const text = escapeHtml(`${r.actualReturnDate}, ${r.actualReturnTime || ''}`);
  return isLate
    ? `<span style="color:var(--danger); font-weight:700;">${text}<br><span class="status-pill overdue" style="margin-top:2px;">Delayed</span></span>`
    : text;
}

function renderRows(rentals) {
  const body = document.getElementById('rentalsBody');
  if (!rentals.length) {
    body.innerHTML = '<tr><td colspan="11">No rentals yet.</td></tr>';
    return;
  }
  body.innerHTML = rentals.map((r) => `
    <tr>
      <td>${r.serialNo}</td>
      <td>${escapeHtml(r.customerName || '')}</td>
      <td>${escapeHtml(r.mobile || '')}</td>
      <td>${escapeHtml(r.bikeRegNo || '')}</td>
      <td>${escapeHtml(r.startDate || '')}</td>
      <td>${escapeHtml(r.returnDate || '')}</td>
      <td>${actualReturnCell(r)}</td>
      <td>${escapeHtml(r.totalAmount || '')}</td>
      <td><span class="status-pill ${r.status === 'returned' ? 'returned' : 'active'}">${r.status === 'returned' ? 'Returned' : 'Active'}</span></td>
      <td><a class="btn btn-secondary" target="_blank" rel="noopener" href="/api/admin/rentals/${r.id}/pdf">View</a></td>
      <td><button type="button" class="btn btn-secondary docs-btn" data-id="${r.id}" data-name="${escapeHtml(r.customerName || '')}">📎 Docs</button></td>
    </tr>
  `).join('');
}

let docsModalRentalId = null;

function openDocsModal(rentalId, customerName) {
  docsModalRentalId = rentalId;
  document.getElementById('docsModalTitle').textContent = customerName ? `Documents — ${customerName}` : 'Documents';
  document.getElementById('docsModalContainer').innerHTML = 'Loading…';
  document.getElementById('docsModalUploadStatus').textContent = '';
  document.getElementById('docsModalFileInput').value = '';
  document.getElementById('docsModalOverlay').hidden = false;

  fetchRentalDocuments(rentalId)
    .then((docs) => { document.getElementById('docsModalContainer').innerHTML = renderDocumentsGrid(docs); })
    .catch((err) => { document.getElementById('docsModalContainer').innerHTML = `<p class="doc-empty">${escapeHtml(err.message)}</p>`; });
}

function closeDocsModal() {
  document.getElementById('docsModalOverlay').hidden = true;
  docsModalRentalId = null;
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  try {
    const res = await fetch('/api/admin/rentals');
    const data = await res.json();
    allRentals = data.rentals || [];
    renderRows(allRentals);
  } catch (err) {
    document.getElementById('rentalsBody').innerHTML = '<tr><td colspan="11">Failed to load rentals.</td></tr>';
  }

  document.getElementById('rentalsBody').addEventListener('click', (e) => {
    const btn = e.target.closest('.docs-btn');
    if (btn) openDocsModal(btn.dataset.id, btn.dataset.name);
  });

  document.getElementById('docsModalCloseBtn').addEventListener('click', closeDocsModal);
  document.getElementById('docsModalCloseBtn2').addEventListener('click', closeDocsModal);
  document.getElementById('docsModalOverlay').addEventListener('click', (e) => {
    if (e.target === document.getElementById('docsModalOverlay')) closeDocsModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('docsModalOverlay').hidden) closeDocsModal();
  });

  document.getElementById('docsModalUploadBtn').addEventListener('click', async () => {
    const files = Array.from(document.getElementById('docsModalFileInput').files || []);
    if (!docsModalRentalId || !files.length) return;
    const status = document.getElementById('docsModalUploadStatus');
    status.className = 'doc-upload-status';
    status.textContent = `Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`;
    try {
      for (const file of files) {
        await uploadRentalDocument(docsModalRentalId, file);
      }
      const docs = await fetchRentalDocuments(docsModalRentalId);
      document.getElementById('docsModalContainer').innerHTML = renderDocumentsGrid(docs);
      document.getElementById('docsModalFileInput').value = '';
      status.textContent = 'Uploaded.';
    } catch (err) {
      status.classList.add('error');
      status.textContent = err.message;
    }
  });

  function applyFilter() {
    const q = searchBox.value.trim().toLowerCase();
    if (!q) { renderRows(allRentals); return; }
    const filtered = allRentals.filter((r) =>
      (r.customerName || '').toLowerCase().includes(q) ||
      (r.mobile || '').toLowerCase().includes(q) ||
      (r.bikeRegNo || '').toLowerCase().includes(q) ||
      String(r.serialNo || '').includes(q)
    );
    renderRows(filtered);
  }

  const searchBox = document.getElementById('searchBox');
  searchBox.addEventListener('input', applyFilter);

  const presetQuery = new URLSearchParams(window.location.search).get('q');
  if (presetQuery) {
    searchBox.value = presetQuery;
    applyFilter();
  }
});
