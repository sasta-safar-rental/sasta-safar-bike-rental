const $ = (id) => document.getElementById(id);

const TYPE_LABEL = { Bike: 'Bike', Scooter: 'Scooty', Car: 'Car' };
// Matches the PUCC / Insurance expiry popup (DOC_ALERT_DAYS in services/dashboardMetrics.js).
const EXPIRY_WARN_DAYS = 30;

// 'expired' | 'expiring' (within warnDays) | 'ok' | 'missing'
function docExpiryState(isoDate, warnDays = EXPIRY_WARN_DAYS) {
  if (!isoDate) return 'missing';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = Math.round((new Date(isoDate + 'T00:00:00') - today) / 86400000);
  if (daysLeft < 0) return 'expired';
  if (daysLeft < warnDays) return 'expiring';
  return 'ok';
}

function hasExpiredDocs(v) {
  return docExpiryState(v.insuranceValidTill) === 'expired' || docExpiryState(v.pucValidTill) === 'expired';
}

function docChip(label, isoDate, warnDays) {
  const state = docExpiryState(isoDate, warnDays);
  const dateText = isoDate
    ? new Date(isoDate + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'Not set';
  const prefix = state === 'expired' ? 'Expired ' : state === 'expiring' ? 'Expires ' : '';
  return `<span class="doc-expiry-chip ${state}">${label}: ${prefix}${dateText}</span>`;
}

const STATUS_LABEL = { Available: 'Available', Rented: 'On Rent', Maintenance: 'Maintenance', 'Not Available': 'Not Available' };
const STATUS_CLASS = { Available: 'available', Rented: 'on-rent', Maintenance: 'maintenance', 'Not Available': 'unavailable' };

const TABS = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'Available', label: 'Available', match: (v) => v.status === 'Available' },
  { key: 'Rented', label: 'On Rent', match: (v) => v.status === 'Rented' },
  { key: 'Maintenance', label: 'Maintenance', match: (v) => v.status === 'Maintenance' },
  { key: 'docs-expired', label: 'Insurance/PUCC Expired', match: hasExpiredDocs },
];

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
  return `₹${(n || 0).toLocaleString('en-IN')}`;
}

function showMsg(text, type) {
  $('pageMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
}

let allVehicles = [];
let occupantByVehicleId = new Map();
let activeTab = 'all';
let editingVehicleId = null;

function renderTabs() {
  const counts = { all: allVehicles.length };
  TABS.forEach((t) => { if (t.key !== 'all') counts[t.key] = allVehicles.filter(t.match).length; });

  $('statusTabs').innerHTML = TABS.map((t) => `
    <button type="button" class="status-tab${t.key === activeTab ? ' active' : ''}" data-tab="${t.key}">
      ${t.label} <span class="status-tab-count">${counts[t.key]}</span>
    </button>
  `).join('');

  document.querySelectorAll('.status-tab').forEach((btn) => {
    btn.addEventListener('click', () => { activeTab = btn.dataset.tab; renderGrid(); });
  });
}

function renderGrid() {
  const tab = TABS.find((t) => t.key === activeTab) || TABS[0];
  const q = $('searchBox').value.trim().toLowerCase();

  const filtered = allVehicles.filter((v) => {
    if (!tab.match(v)) return false;
    if (!q) return true;
    return (v.registrationNo || '').toLowerCase().includes(q) || (v.makeModel || '').toLowerCase().includes(q);
  });

  $('vehiclesSubtitle').textContent = `${allVehicles.length} vehicle${allVehicles.length === 1 ? '' : 's'} in fleet`;

  const grid = $('vehicleGrid');
  if (!filtered.length) {
    grid.innerHTML = '<p class="hint">No vehicles match.</p>';
    return;
  }

  grid.innerHTML = filtered.map((v) => {
    const occupant = occupantByVehicleId.get(v.id);
    const statusLabel = STATUS_LABEL[v.status] || v.status;
    const statusClass = STATUS_CLASS[v.status] || '';

    let actionHtml;
    if (v.status === 'Rented' && occupant) {
      actionHtml = `<a class="btn btn-navy vehicle-action-btn" href="/return-vehicle.html?rentalId=${occupant.id}">↩ Process Return</a>`;
    } else if (v.status === 'Available') {
      actionHtml = `<a class="btn btn-navy vehicle-action-btn" href="/new-rental.html">+ New Rental</a>`;
    } else {
      actionHtml = `<span class="vehicle-action-placeholder">${escapeHtml(statusLabel)}</span>`;
    }

    const occupantHtml = occupant ? `
      <div class="vehicle-occupant">
        <span class="avatar-circle" style="background:${avatarColorFor(occupant.customerName)}">${escapeHtml(initials(occupant.customerName))}</span>
        <div>
          <div class="vehicle-occupant-name">${escapeHtml(occupant.customerName || '-')}</div>
          <div class="vehicle-occupant-due ${occupant.isOverdue ? 'overdue' : ''}">${escapeHtml(occupant.isOverdue ? `Overdue since ${occupant.returnDate} ${occupant.returnTime || ''}` : `Due ${occupant.returnDate} ${occupant.returnTime || ''}`)}</div>
        </div>
      </div>
    ` : '';

    return `
      <div class="vehicle-card${hasExpiredDocs(v) ? ' docs-expired' : ''}">
        <div class="vehicle-card-top">
          <span class="status-pill-dot ${statusClass}"><span class="dot"></span>${escapeHtml(statusLabel)}</span>
          <span class="type-badge">${escapeHtml(TYPE_LABEL[v.type] || v.type || 'Scooty')}</span>
        </div>
        <div class="vehicle-card-body">
          <div class="vehicle-title-row">
            <h3>${escapeHtml(v.makeModel)}</h3>
          </div>
          <div class="vehicle-subtitle">${escapeHtml(v.colour || '-')} · ${escapeHtml(v.year || '-')} · ${escapeHtml(v.fuel || '-')}</div>
          <div class="plate-badge"><span class="plate-flag">IND</span><span class="plate-no">${escapeHtml(v.registrationNo)}</span></div>
          <div class="vehicle-stats-row">
            <div><span class="label">PER DAY</span><strong>${formatCurrency(v.ratePerDay)}</strong></div>
            <div><span class="label">PER HOUR</span><strong>${formatCurrency(v.ratePerHour)}</strong></div>
            <div><span class="label">DEPOSIT</span><strong>${formatCurrency(v.securityDeposit)}</strong></div>
          </div>
          <div class="vehicle-odometer">🔄 ${(v.odometerReading || 0).toLocaleString('en-IN')} km</div>
          <div class="doc-expiry-row">
            ${docChip('Insurance', v.insuranceValidTill)}
            ${docChip('PUCC', v.pucValidTill)}
          </div>
          ${occupantHtml}
          <div class="vehicle-actions">
            ${actionHtml}
            <button type="button" class="icon-btn-edit" data-edit-id="${v.id}" title="Edit">✏️</button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => openEditModal(Number(btn.dataset.editId)));
  });
}

async function loadVehicles() {
  try {
    const [vehiclesRes, rentalsRes] = await Promise.all([
      fetch('/api/vehicles'),
      fetch('/api/admin/rentals'),
    ]);
    const vehiclesData = await vehiclesRes.json();
    const rentalsData = await rentalsRes.json();

    allVehicles = vehiclesData.vehicles || [];

    occupantByVehicleId = new Map();
    (rentalsData.rentals || [])
      .filter((r) => r.status !== 'returned' && r.vehicleId)
      .forEach((r) => occupantByVehicleId.set(r.vehicleId, r));

    renderTabs();
    renderGrid();

    // Deep link from the PUCC expiry popup: /vehicles.html?edit=<id>
    const editId = Number(new URLSearchParams(window.location.search).get('edit'));
    if (editId && allVehicles.some((v) => v.id === editId)) {
      openEditModal(editId);
      history.replaceState(null, '', '/vehicles.html');
      const pucInput = $('vPucValidTill');
      pucInput.focus();
      pucInput.scrollIntoView({ block: 'center' });
    }
  } catch (err) {
    $('vehicleGrid').innerHTML = '<p class="hint">Failed to load vehicles.</p>';
  }
}

async function loadBusinessSubtitle() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const b = data.business || {};
    $('dashSubtitle').textContent = `${b.parent || b.name || 'NCSS Enterprises'} · Fleet management`;
  } catch (err) {
    // Non-critical - leave the default placeholder text.
  }
}

// ---------- Add / Edit modal ----------

function resetModalFields() {
  $('vRegNo').value = '';
  $('vMake').value = '';
  $('vModel').value = '';
  $('vType').value = 'Scooter';
  $('vFuel').value = 'Petrol';
  $('vColour').value = 'White';
  $('vYear').value = new Date().getFullYear();
  $('vOdometer').value = 0;
  $('vStatus').value = 'Available';
  $('vRatePerDay').value = 0;
  $('vRatePerHour').value = 0;
  $('vSecurityDeposit').value = 0;
  $('vInsuranceValidTill').value = '';
  $('vPucValidTill').value = '';
  $('vChassisNo').value = '';
  $('vEngineNo').value = '';
  $('vNotes').value = '';
}

function openAddModal() {
  editingVehicleId = null;
  $('vehicleModalTitle').textContent = 'Add Vehicle';
  $('saveVehicleBtn').textContent = '✓ Save Vehicle';
  resetModalFields();
  $('vehicleModalOverlay').hidden = false;
}

function openEditModal(id) {
  const v = allVehicles.find((x) => x.id === id);
  if (!v) return;
  editingVehicleId = id;
  $('vehicleModalTitle').textContent = 'Edit Vehicle';
  $('saveVehicleBtn').textContent = '✓ Save Changes';

  $('vRegNo').value = v.registrationNo || '';
  $('vMake').value = v.make || '';
  $('vModel').value = v.model || '';
  $('vType').value = v.type || 'Scooter';
  $('vFuel').value = v.fuel || 'Petrol';
  $('vColour').value = v.colour || 'White';
  $('vYear').value = v.year || new Date().getFullYear();
  $('vOdometer').value = v.odometerReading || 0;
  $('vStatus').value = v.status || 'Available';
  $('vRatePerDay').value = v.ratePerDay || 0;
  $('vRatePerHour').value = v.ratePerHour || 0;
  $('vSecurityDeposit').value = v.securityDeposit || 0;
  $('vInsuranceValidTill').value = v.insuranceValidTill || '';
  $('vPucValidTill').value = v.pucValidTill || '';
  $('vChassisNo').value = v.chassisNo || '';
  $('vEngineNo').value = v.engineNo || '';
  $('vNotes').value = v.notes || '';

  $('vehicleModalOverlay').hidden = false;
}

function closeModal() {
  $('vehicleModalOverlay').hidden = true;
}

async function saveVehicle() {
  const registrationNo = $('vRegNo').value.trim();
  const make = $('vMake').value.trim();
  const model = $('vModel').value.trim();
  if (!registrationNo || !make || !model) {
    showMsg('Registration No., Make, and Model are required.', 'error');
    return;
  }

  const payload = {
    registrationNo,
    make,
    model,
    makeModel: `${make} ${model}`.trim(),
    type: $('vType').value,
    fuel: $('vFuel').value,
    colour: $('vColour').value,
    year: Number($('vYear').value) || new Date().getFullYear(),
    odometerReading: Number($('vOdometer').value) || 0,
    status: $('vStatus').value,
    ratePerDay: Number($('vRatePerDay').value) || 0,
    ratePerHour: Number($('vRatePerHour').value) || 0,
    securityDeposit: Number($('vSecurityDeposit').value) || 0,
    insuranceValidTill: $('vInsuranceValidTill').value,
    pucValidTill: $('vPucValidTill').value,
    chassisNo: $('vChassisNo').value.trim(),
    engineNo: $('vEngineNo').value.trim(),
    notes: $('vNotes').value.trim(),
  };

  const btn = $('saveVehicleBtn');
  btn.disabled = true;
  try {
    const url = editingVehicleId ? `/api/vehicles/${editingVehicleId}` : '/api/vehicles';
    const method = editingVehicleId ? 'PATCH' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save vehicle');

    $('pageMsg').innerHTML = '';
    closeModal();
    loadVehicles();
  } catch (err) {
    showMsg(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  loadBusinessSubtitle();
  loadVehicles();

  $('openModalBtn').addEventListener('click', openAddModal);
  $('vehicleModalCloseBtn').addEventListener('click', closeModal);
  $('vehicleModalCancelBtn').addEventListener('click', closeModal);
  $('saveVehicleBtn').addEventListener('click', saveVehicle);
  $('vehicleModalOverlay').addEventListener('click', (e) => {
    if (e.target === $('vehicleModalOverlay')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('vehicleModalOverlay').hidden) closeModal();
  });

  $('searchBox').addEventListener('input', renderGrid);
});
