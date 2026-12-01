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
// Keep in sync with services/dateUtils.js formatDurationLabel.
function formatDurationLabel(ms) {
  if (ms <= 0) return '0h';
  const totalHours = Math.ceil(ms / 3600000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (!days) return `${hours}h`;
  return hours ? `${days}d ${hours}h` : `${days}d`;
}
function formatLeftLabel(ms) {
  if (ms <= 0) return 'Due now';
  const totalHours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  if (totalHours >= 24) {
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return `${days}d ${hours}h left`;
  }
  return `${totalHours}h ${minutes}m left`;
}

const AVATAR_COLORS = ['#2f7de1', '#29a86a', '#ef9d1f', '#8a5cf6', '#17a398', '#e05c7a', '#5b6cff'];
function avatarColorFor(name) {
  const str = name || '?';
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
function initials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return (((parts[0] && parts[0][0]) || '') + ((parts[1] && parts[1][0]) || '')).toUpperCase();
}

function formatCurrency(n) {
  return `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
}

const $ = (id) => document.getElementById(id);
let allRentals = [];
let selectedRental = null;

function showMsg(text, type) {
  $('pageMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
}
function showModalMsg(text, type) {
  $('modalMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
}

// ---------- Queue rendering ----------

function renderRow(r) {
  const expectedAt = parseDisplayDateTime(r.returnDate, r.returnTime);
  const startAt = parseDisplayDateTime(r.startDate, r.startTime);
  const now = new Date();
  const msLeft = expectedAt ? expectedAt - now : 0;

  let barClass = 'green';
  let leftLabel = '-';
  let leftClass = 'green';
  if (r.isOverdue) {
    barClass = 'red'; leftClass = 'red';
    leftLabel = `Overdue ${r.overdueLabel}`;
  } else if (expectedAt) {
    leftLabel = formatLeftLabel(msLeft);
    if (msLeft < 2 * 3600000) { barClass = 'amber'; leftClass = 'amber'; }
  }

  const capMs = 48 * 3600000;
  let pct = 0;
  if (r.isOverdue) pct = 100;
  else if (expectedAt) pct = Math.round(Math.max(0, Math.min(1, 1 - (msLeft / capMs))) * 100);

  return `
    <div class="return-list-row">
      <div class="return-row-vehicle">
        <div>
          <div class="plate-badge small"><span class="plate-flag">IND</span><span class="plate-no">${escapeHtml(r.bikeRegNo || '-')}</span></div>
          <div class="return-row-model">${escapeHtml(r.bikeMakeModel || r.bikeRegNo || '-')}</div>
          <div class="return-row-sub">Agmt. ${r.serialNo} · Daily @ ${formatCurrency(r.rentalChargesPerDay)} · Deposit ${formatCurrency(r.securityDeposit)}</div>
        </div>
      </div>
      <div class="return-row-renter">
        <span class="avatar-circle" style="background:${avatarColorFor(r.customerName)}">${escapeHtml(initials(r.customerName))}</span>
        <div>
          <div class="return-row-renter-name">${escapeHtml(r.customerName || '-')}</div>
          <div class="return-row-renter-phone">+91 ${escapeHtml(r.mobile || '-')}</div>
        </div>
      </div>
      <div class="return-row-due">
        <div class="return-row-due-label">Due back</div>
        <div class="return-row-due-value">${escapeHtml(r.returnDate ? `${r.returnDate}, ${r.returnTime || ''}` : '-')}</div>
        <div class="return-progress-track"><div class="return-progress-fill ${barClass}" style="width:${pct}%"></div></div>
        <div class="return-row-timeleft ${leftClass}">${escapeHtml(leftLabel)}</div>
      </div>
      <div class="return-row-actions">
        <a class="icon-btn-plain" href="/api/admin/rentals/${r.id}/pdf" target="_blank" rel="noopener" title="View agreement">📄</a>
        <a class="icon-btn-plain" href="/rental-history.html?q=${encodeURIComponent(String(r.serialNo))}" title="View in rental history">📅</a>
        <button type="button" class="btn btn-navy" data-return-id="${r.id}">↩ Return</button>
      </div>
    </div>
  `;
}

function renderSection(wrapId, title, badgeClass, rentals) {
  const wrap = $(wrapId);
  if (!rentals.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = `
    <div class="section-title"><span class="badge-num ${badgeClass}">${rentals.length}</span> ${title}</div>
    <div class="return-list">${rentals.map(renderRow).join('')}</div>
  `;
  wrap.querySelectorAll('[data-return-id]').forEach((btn) => {
    btn.addEventListener('click', () => openReturnModal(Number(btn.dataset.returnId)));
  });
}

function renderReturnedToday(rentals) {
  const panel = $('returnedTodayPanel');
  if (!rentals.length) { panel.hidden = true; return; }
  panel.hidden = false;
  $('returnedTodayBody').innerHTML = rentals.map((r) => `
    <tr>
      <td>${r.serialNo}</td>
      <td>${escapeHtml(r.bikeRegNo || '-')}</td>
      <td>${escapeHtml(r.customerName || '-')}</td>
      <td>${escapeHtml(r.actualReturnTime || '-')}</td>
      <td>${formatCurrency(r.finalInvoiceTotal != null ? r.finalInvoiceTotal : r.totalAmount)}</td>
      <td><a class="btn btn-secondary" href="/api/rentals/${r.id}/return-pdf" target="_blank" rel="noopener">Invoice</a></td>
    </tr>
  `).join('');
}

function renderQueue() {
  const todayIso = localIsoDate();
  const todayDisplay = formatDateDisplay(todayIso);

  const active = allRentals.filter((r) => r.status !== 'returned');
  const overdue = active.filter((r) => r.isOverdue);
  const dueToday = active.filter((r) => !r.isOverdue && r.returnDate === todayDisplay);
  const upcoming = active.filter((r) => !r.isOverdue && r.returnDate !== todayDisplay);
  const returnedToday = allRentals.filter((r) => r.status === 'returned' && r.actualReturnDate === todayDisplay);

  renderSection('overdueSectionWrap', 'OVERDUE', 'overdue', overdue);
  renderSection('dueTodaySectionWrap', 'DUE TODAY', 'due-today', dueToday);
  renderSection('upcomingSectionWrap', 'UPCOMING', 'upcoming', upcoming);
  renderReturnedToday(returnedToday);

  $('emptyQueueMsg').hidden = !!(overdue.length || dueToday.length || upcoming.length || returnedToday.length);
}

// ---------- Settlement modal ----------

// Preview of services/settlementCalc.js - the server recomputes the final
// figures. Late charges are whatever the admin enters (no automatic fee).
function computeLiveSettlement(rental) {
  const bookedRent = Number(rental.totalRentalCharges) || 0;

  const expectedReturnAt = parseDisplayDateTime(rental.returnDate, rental.returnTime);
  const actualDate = formatDateDisplay($('returnDate').value);
  const actualTime = formatTimeDisplay($('returnTime').value);
  const actualReturnAt = parseDisplayDateTime(actualDate, actualTime);

  const lateReturn = Math.max(0, Number($('lateCharges').value) || 0);
  const overdueLabel = expectedReturnAt && actualReturnAt && actualReturnAt > expectedReturnAt
    ? formatDurationLabel(actualReturnAt - expectedReturnAt)
    : '';

  const startAt = parseDisplayDateTime(rental.startDate, rental.startTime);
  const usageMs = startAt && actualReturnAt ? Math.max(0, actualReturnAt - startAt) : 0;
  const usageLabel = usageMs ? formatDurationLabel(usageMs) : '-';

  const damageCharges = Number($('damageCharges').value) || 0;
  const fuelCharges = Number($('fuelCharges').value) || 0;
  const otherCharges = Number($('otherCharges').value) || 0;

  const taxableValue = bookedRent + lateReturn + damageCharges + fuelCharges + otherCharges;
  const igst = rental.gstInterState ? Math.round(taxableValue * 0.18 * 100) / 100 : 0;
  const cgst = rental.gstInterState ? 0 : Math.round(taxableValue * 0.09 * 100) / 100;
  const sgst = cgst;
  const finalInvoiceTotal = Math.round((taxableValue + cgst + sgst + igst) * 100) / 100;

  const rentAlreadyPaid = bookedRent;
  const balanceDue = Math.round((finalInvoiceTotal - rentAlreadyPaid) * 100) / 100;

  const securityDeposit = Number(rental.securityDeposit) || 0;
  const adjustDuesFromDeposit = $('adjustDuesFromDeposit').checked;

  let depositRefund = securityDeposit;
  let outstandingBalance = Math.max(0, balanceDue);
  if (adjustDuesFromDeposit && balanceDue > 0) {
    depositRefund = Math.max(0, securityDeposit - balanceDue);
    outstandingBalance = Math.max(0, balanceDue - securityDeposit);
  }

  return {
    bookedRent, usageLabel, lateReturn, overdueLabel, damageCharges, fuelCharges, otherCharges,
    taxableValue, cgst, sgst, igst, finalInvoiceTotal, rentAlreadyPaid, balanceDue,
    securityDeposit, depositRefund: Math.round(depositRefund * 100) / 100,
    outstandingBalance: Math.round(outstandingBalance * 100) / 100,
  };
}

function renderSettlement() {
  if (!selectedRental) return;
  const s = computeLiveSettlement(selectedRental);

  $('lateHint').textContent = s.overdueLabel
    ? `Returned ${s.overdueLabel} late - enter late charges, if any.`
    : 'Returned on time.';

  const rows = [
    ['Booked Rent', formatCurrency(s.bookedRent)],
    ['Usage', s.usageLabel, true],
    ['Late Return', formatCurrency(s.lateReturn)],
    ['Damage Charges', formatCurrency(s.damageCharges)],
    ['Fuel Charges', formatCurrency(s.fuelCharges)],
    ['Other Charges', formatCurrency(s.otherCharges)],
    ['Taxable Value', formatCurrency(s.taxableValue)],
    ['CGST @ 9%', formatCurrency(s.cgst)],
    ['SGST @ 9%', formatCurrency(s.sgst)],
    ['IGST @ 18%', formatCurrency(s.igst)],
  ];

  $('settlementBody').innerHTML = `
    ${rows.map(([label, val, muted]) => `
      <div class="settlement-row${muted ? ' muted' : ''}"><span>${label}</span><span class="amt">${escapeHtml(val)}</span></div>
    `).join('')}
    <div class="settlement-row total"><span>Final Invoice Total</span><span class="amt">${formatCurrency(s.finalInvoiceTotal)}</span></div>
    <div class="settlement-row"><span>Less: Rent Already Paid</span><span class="amt">-${formatCurrency(s.rentAlreadyPaid)}</span></div>
    <div class="settlement-row total"><span>Balance Due</span><span class="amt">${formatCurrency(s.balanceDue)}</span></div>
    <div class="settlement-row"><span>Security Deposit Held</span><span class="amt">${formatCurrency(s.securityDeposit)}</span></div>
    ${s.outstandingBalance > 0
      ? `<div class="settlement-banner due"><div class="sb-label">Outstanding balance from customer</div><div class="sb-amount">${formatCurrency(s.outstandingBalance)}</div></div>`
      : `<div class="settlement-banner refund"><div class="sb-label">Refund to customer · ${escapeHtml($('settlementMode').value)}</div><div class="sb-amount">${formatCurrency(s.depositRefund)}</div></div>`}
  `;
}

function openReturnModal(rentalId) {
  const rental = allRentals.find((r) => r.id === rentalId);
  if (!rental) return;
  selectedRental = rental;

  $('modalMsg').innerHTML = '';
  $('returnModalTitle').textContent = `Return Vehicle — Agmt. ${rental.serialNo}`;
  $('returnVehicleName').textContent = rental.bikeMakeModel || rental.bikeRegNo || '-';
  $('returnVehiclePlate').textContent = rental.bikeRegNo || '-';
  $('returnCustomerLine').textContent = `${rental.customerName || '-'} · +91 ${rental.mobile || '-'}`;
  $('statRentedOn').textContent = `${rental.startDate || '-'}, ${rental.startTime || ''}`;
  $('statExpectedReturn').textContent = `${rental.returnDate || '-'}, ${rental.returnTime || ''}`;
  $('statOdometerOut').textContent = rental.bikeOdometerOut ? `${rental.bikeOdometerOut.toLocaleString('en-IN')} km` : '-';

  const now = new Date();
  $('returnDate').value = localIsoDate(now);
  $('returnTime').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  $('odometerReading').min = rental.bikeOdometerOut || 0;
  $('odometerReading').placeholder = rental.bikeOdometerOut ? `≥ ${rental.bikeOdometerOut}` : '';
  $('odometerReading').value = '';
  $('lateCharges').value = 0;
  $('damageCharges').value = 0;
  $('fuelCharges').value = 0;
  $('otherCharges').value = 0;
  $('remarks').value = '';
  $('adjustDuesFromDeposit').checked = true;

  $('returnModalOverlay').hidden = false;
  renderSettlement();
}

function closeReturnModal() {
  $('returnModalOverlay').hidden = true;
  selectedRental = null;
}

async function loadQueue() {
  try {
    const res = await fetch('/api/admin/rentals');
    const data = await res.json();
    allRentals = data.rentals || [];
    renderQueue();

    const params = new URLSearchParams(window.location.search);
    const preselect = params.get('rentalId');
    if (preselect && allRentals.some((r) => String(r.id) === preselect)) {
      openReturnModal(Number(preselect));
    }
  } catch (err) {
    showMsg('Failed to load rentals.', 'error');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  loadQueue();

  ['returnDate', 'returnTime', 'lateCharges', 'damageCharges', 'fuelCharges', 'otherCharges', 'adjustDuesFromDeposit', 'settlementMode']
    .forEach((id) => $(id).addEventListener('input', renderSettlement));

  $('returnCancelBtn').addEventListener('click', closeReturnModal);
  $('returnModalCloseBtn').addEventListener('click', closeReturnModal);
  $('returnModalOverlay').addEventListener('click', (e) => {
    if (e.target === $('returnModalOverlay')) closeReturnModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('returnModalOverlay').hidden) closeReturnModal();
  });

  $('submitReturnBtn').addEventListener('click', async () => {
    if (!selectedRental) return;
    if (!$('odometerReading').value) { showModalMsg('Enter the odometer reading at return.', 'error'); return; }

    const payload = {
      date: formatDateDisplay($('returnDate').value),
      time: formatTimeDisplay($('returnTime').value),
      odometerReading: Number($('odometerReading').value),
      fuelLevelIn: $('fuelLevelIn').value,
      condition: $('condition').value,
      lateCharges: Number($('lateCharges').value) || 0,
      damageCharges: Number($('damageCharges').value) || 0,
      fuelCharges: Number($('fuelCharges').value) || 0,
      otherCharges: Number($('otherCharges').value) || 0,
      settlementMode: $('settlementMode').value,
      remarks: $('remarks').value.trim(),
      adjustDuesFromDeposit: $('adjustDuesFromDeposit').checked,
    };

    const btn = $('submitReturnBtn');
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Processing…';
    try {
      const res = await fetch(`/api/rentals/${selectedRental.id}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to record return');

      closeReturnModal();
      showMsg('Vehicle returned and invoice generated.', 'success');
      if (data.pdfUrl) window.open(data.pdfUrl, '_blank');
      loadQueue();
    } catch (err) {
      showModalMsg(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
});
