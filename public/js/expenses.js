const $ = (id) => document.getElementById(id);

const CATEGORY_COLORS = {
  'Staff Salary': '#2f7de1',
  'Shop Rent': '#29a86a',
  Maintenance: '#ef9d1f',
  Electricity: '#8a5cf6',
  Marketing: '#17a398',
  'GST Payment': '#c62828',
  Other: '#8a94a6',
};

const SCOPE_LABEL = { month: 'This month', 'last-month': 'Last month', all: 'All time' };

let allExpenses = [];
let rentalGstEntries = null; // null until loaded
let vehiclesCache = [];

function formatCurrency(n) {
  return `₹${(n || 0).toLocaleString('en-IN')}`;
}

function showMsg(text, type) {
  $('pageMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
}

function inScope(dateStr, scope) {
  if (scope === 'all') return true;
  const d = new Date(dateStr);
  const now = new Date();
  if (scope === 'month') {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  if (scope === 'last-month') {
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return d.getFullYear() === lm.getFullYear() && d.getMonth() === lm.getMonth();
  }
  return true;
}

function renderTable(expenses) {
  const body = $('expensesBody');
  if (!expenses.length) {
    body.innerHTML = '<tr><td colspan="8">No expenses in this period.</td></tr>';
    return;
  }
  body.innerHTML = expenses.map((e) => `
    <tr>
      <td>${new Date(e.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
      <td><span class="cat-pill">${escapeHtml(e.category)}</span></td>
      <td>${escapeHtml(e.note || '-')}</td>
      <td>${escapeHtml(e.vehicleRegNo || '—')}</td>
      <td>${escapeHtml(e.mode || '-')}</td>
      <td>${escapeHtml(formatCurrency(e.amount))}</td>
      <td>${e.gstAmount ? `${formatCurrency(e.gstAmount)}<span class="gst-tag" title="${escapeHtml(e.supplierGstin ? 'Supplier GSTIN ' + e.supplierGstin : 'GST bill')}">GST</span>` : '—'}</td>
      <td><button type="button" class="icon-btn-delete" data-delete-id="${e.id}" title="Delete">🗑️</button></td>
    </tr>
  `).join('');

  body.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => deleteExpense(btn.dataset.deleteId));
  });
}

function renderCategoryBreakdown(expenses) {
  const totals = {};
  expenses.forEach((e) => {
    totals[e.category] = (totals[e.category] || 0) + Number(e.amount || 0);
  });
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const box = $('categoryBreakdown');

  if (!entries.length) {
    box.innerHTML = '<p class="hint" style="margin:0;">No expenses in this period.</p>';
    return;
  }

  const max = Math.max(...entries.map(([, amount]) => amount));
  box.innerHTML = entries.map(([category, amount]) => {
    const color = CATEGORY_COLORS[category] || CATEGORY_COLORS.Other;
    const widthPct = Math.max(4, Math.round((amount / max) * 100));
    return `
      <div class="cat-bar-item">
        <div class="cat-bar-head">
          <span>${escapeHtml(category)}</span>
          <strong>${formatCurrency(amount)}</strong>
        </div>
        <div class="cat-bar-track">
          <div class="cat-bar-fill" style="width:${widthPct}%; background:${color};"></div>
        </div>
      </div>
    `;
  }).join('');
}

function applyScope() {
  const scope = $('scopeSelect').value;
  const filtered = allExpenses.filter((e) => inScope(e.date, scope));
  const total = filtered.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const inputGst = filtered.reduce((sum, e) => sum + Number(e.gstAmount || 0), 0);

  $('expensesSubtitle').textContent = `${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'} · ${SCOPE_LABEL[scope]} · Total ${formatCurrency(total)} · Input GST ${formatCurrency(inputGst)}`;
  renderTable(filtered);
  renderCategoryBreakdown(filtered);
  renderRentalGst(scope);
}

const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

// Separate from expenses: never added to the expense total.
function renderRentalGst(scope) {
  if (!rentalGstEntries) return;
  const rows = rentalGstEntries.filter((g) => inScope(g.date, scope));
  const total = Math.round(rows.reduce((sum, g) => sum + Number(g.amount || 0), 0) * 100) / 100;
  const collected = Math.round(rows.filter((g) => g.returned).reduce((sum, g) => sum + Number(g.amount || 0), 0) * 100) / 100;

  $('rentalGstSubtitle').textContent = `${rows.length} rental${rows.length === 1 ? '' : 's'} · ${SCOPE_LABEL[scope]} · Total GST charged ${formatCurrency(total)} · Collected at return ${formatCurrency(collected)} · Due at return ${formatCurrency(Math.round((total - collected) * 100) / 100)}`;

  const body = $('rentalGstBody');
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="7">No GST charged on rentals in this period.</td></tr>';
    return;
  }
  body.innerHTML = rows.map((g) => `
    <tr>
      <td>${escapeHtml(fmtDate(g.date))}</td>
      <td>${escapeHtml(g.agreementNo)}</td>
      <td>${escapeHtml(g.invoiceNo)}</td>
      <td>${escapeHtml(g.customerName || '-')}</td>
      <td>${escapeHtml(g.vehicleRegNo || '—')}</td>
      <td>${g.returned ? 'Collected at return' : 'Due at return'}</td>
      <td>${escapeHtml(formatCurrency(g.amount))}</td>
    </tr>
  `).join('') + `
    <tr>
      <td colspan="6"><strong>Total</strong></td>
      <td><strong>${escapeHtml(formatCurrency(total))}</strong></td>
    </tr>`;
}

async function loadRentalGst() {
  try {
    const res = await fetch('/api/expenses/rental-gst');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load');
    rentalGstEntries = data.entries || [];
    renderRentalGst($('scopeSelect').value);
  } catch (err) {
    $('rentalGstSubtitle').textContent = 'Could not load GST charged on rentals.';
    $('rentalGstBody').innerHTML = '<tr><td colspan="7">—</td></tr>';
  }
}

async function loadExpenses() {
  const res = await fetch('/api/expenses');
  const data = await res.json();
  allExpenses = data.expenses || [];
  applyScope();
}

async function loadVehiclesIntoModal() {
  try {
    const res = await fetch('/api/vehicles');
    const data = await res.json();
    vehiclesCache = data.vehicles || [];
    $('expVehicle').innerHTML = '<option value="">—</option>' +
      vehiclesCache.map((v) => `<option value="${v.id}">${escapeHtml(v.registrationNo)} · ${escapeHtml(v.makeModel)}</option>`).join('');
  } catch (err) {
    // Non-critical - the vehicle field is optional.
  }
}

function openModal() {
  $('expDate').value = localIsoDate();
  $('expCategory').selectedIndex = 0;
  $('expAmount').value = '';
  $('expMode').selectedIndex = 0;
  $('expVehicle').value = '';
  $('expNote').value = '';
  $('expHasGst').checked = false;
  $('expGstAmount').value = '';
  $('expSupplierGstin').value = '';
  syncGstFields();
  $('expenseModalOverlay').hidden = false;
}

// A GST payment to the government settles the liability - it carries no
// input credit of its own, so the GST-bill toggle doesn't apply to it.
function syncGstFields() {
  const isGstPayment = $('expCategory').value === 'GST Payment';
  if (isGstPayment) $('expHasGst').checked = false;
  $('expGstToggleRow').hidden = isGstPayment;
  $('expGstFields').hidden = !$('expHasGst').checked;
}

function closeModal() {
  $('expenseModalOverlay').hidden = true;
}

async function addExpense() {
  const category = $('expCategory').value;
  const amount = Number($('expAmount').value);
  const date = $('expDate').value;
  const mode = $('expMode').value;
  const vehicleId = $('expVehicle').value || undefined;
  const note = $('expNote').value.trim();
  const hasGst = $('expHasGst').checked;
  const gstAmount = hasGst ? Number($('expGstAmount').value) : 0;
  const supplierGstin = hasGst ? $('expSupplierGstin').value.trim().toUpperCase() : '';

  if (!amount || amount <= 0 || !date) {
    showMsg('Enter a valid amount and date.', 'error');
    return;
  }
  if (hasGst && (!gstAmount || gstAmount <= 0 || gstAmount >= amount)) {
    showMsg('Enter the GST amount included in this bill (more than 0, less than the total amount).', 'error');
    return;
  }

  const btn = $('addExpenseBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/api/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, amount, date, mode, vehicleId, note, gstAmount, supplierGstin }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add expense');

    $('pageMsg').innerHTML = '';
    closeModal();
    loadExpenses();
  } catch (err) {
    showMsg(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteExpense(id) {
  try {
    const res = await fetch(`/api/expenses/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to delete expense');
    loadExpenses();
  } catch (err) {
    showMsg(err.message, 'error');
  }
}

async function loadBusinessSubtitle() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const b = data.business || {};
    $('dashSubtitle').textContent = `${b.parent || b.name || 'NCSS Enterprises'} · Business expenses`;
  } catch (err) {
    // Non-critical - leave the default placeholder text.
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  loadBusinessSubtitle();
  loadVehiclesIntoModal();
  loadExpenses();
  loadRentalGst();

  $('scopeSelect').addEventListener('change', applyScope);
  $('openModalBtn').addEventListener('click', openModal);
  $('modalCloseBtn').addEventListener('click', closeModal);
  $('modalCancelBtn').addEventListener('click', closeModal);
  $('addExpenseBtn').addEventListener('click', addExpense);
  $('expHasGst').addEventListener('change', syncGstFields);
  $('expCategory').addEventListener('change', syncGstFields);
  $('expenseModalOverlay').addEventListener('click', (e) => {
    if (e.target === $('expenseModalOverlay')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('expenseModalOverlay').hidden) closeModal();
  });
});
