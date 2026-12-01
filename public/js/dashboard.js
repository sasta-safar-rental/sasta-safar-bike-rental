const $ = (id) => document.getElementById(id);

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

function formatShortAmount(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

function formatCurrency(n) {
  return `₹${(n || 0).toLocaleString('en-IN')}`;
}

function greetingTimeOfDay() {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

// ---------- Business name / greeting ----------

async function loadBusinessInfo() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const b = data.business || {};
    const name = b.parent || b.name || 'your business';
    $('dashSubtitle').textContent = `${b.parent || b.name || 'NCSS Enterprises'} · Business overview`;
    $('greetingSub').textContent = `Here's what's happening at ${b.name || name} today.`;
  } catch (err) {
    // Non-critical - leave the default placeholder text.
  }
}

function setGreeting() {
  $('greetingText').textContent = `Good ${greetingTimeOfDay()}, Admin 👋`;
}

// ---------- Dashboard stats ----------

async function loadDashboardStats() {
  try {
    const res = await fetch('/api/admin/dashboard-stats');
    const data = await res.json();

    $('statTotalVehicles').textContent = data.totalVehicles;
    $('statAvailable').textContent = data.available;
    $('statActiveRentals').textContent = data.activeRentals;
    $('statTodayReturns').textContent = data.todayReturnsCount;
    $('statTodayCollection').textContent = formatCurrency(data.todayCollection);

    renderOverdueBanner(data.overdueRentals);
    renderCollectionPanel(data.collection, data.depositsHeld, data.customersCount);
    renderVehicleStatus(data.vehicleStatusCounts, data.totalVehicles, data.fleetUtilizationPct);
    renderTodaysReturns(data.todaysReturns);
    renderRecentRentals(data.recentRentals);
  } catch (err) {
    console.error(err);
  }
}

function renderOverdueBanner(overdueRentals) {
  const banner = $('overdueBanner');
  if (!overdueRentals || !overdueRentals.length) { banner.hidden = true; return; }

  const first = overdueRentals[0];
  const extra = overdueRentals.length - 1;
  const extraText = extra > 0 ? ` and ${extra} other${extra > 1 ? 's' : ''}` : '';
  $('overdueBannerText').innerHTML = `<strong>${overdueRentals.length} rental${overdueRentals.length > 1 ? 's' : ''} overdue</strong>: ${escapeHtml(first.bikeRegNo || 'Vehicle')} (${escapeHtml(first.customerName || 'Customer')})${extraText}. Add late charges, if any, when closing the rental.`;
  banner.hidden = false;
}

function renderCollectionPanel(collection, depositsHeld, customersCount) {
  if (!collection) return;

  const pct = collection.vsLastMonthPct;
  const pctClass = pct < 0 ? 'down' : pct > 0 ? 'up' : '';
  const pctArrow = pct < 0 ? '▼' : pct > 0 ? '▲' : '';

  $('collectionStatsRow').innerHTML = `
    <div>
      <div class="collection-stat-label">This Month</div>
      <div class="collection-stat-value">${formatCurrency(collection.thisMonth)}</div>
    </div>
    <div>
      <div class="collection-stat-label">vs Last Month</div>
      <div class="collection-stat-value ${pctClass}">${pctArrow} ${Math.abs(pct)}%</div>
    </div>
    <div>
      <div class="collection-stat-label">Deposits Held</div>
      <div class="collection-stat-value">${formatCurrency(depositsHeld)}</div>
    </div>
    <div>
      <div class="collection-stat-label">Customers</div>
      <div class="collection-stat-value">${customersCount}</div>
    </div>
  `;

  const series = collection.series || [];
  const max = Math.max(1, ...series.map((d) => d.amount));
  const todayD = new Date();
  const todayIso = `${todayD.getFullYear()}-${String(todayD.getMonth() + 1).padStart(2, '0')}-${String(todayD.getDate()).padStart(2, '0')}`;

  $('collectionChart').innerHTML = series.map((d) => {
    const isToday = d.date === todayIso;
    const heightPct = Math.max(2, Math.round((d.amount / max) * 100));
    const dateObj = new Date(d.date + 'T00:00:00');
    const label = dateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    return `
      <div class="chart-bar-col" title="${label}: ${formatCurrency(d.amount)}">
        ${isToday && d.amount > 0 ? `<div class="chart-bar-value">${formatShortAmount(d.amount)}</div>` : ''}
        <div class="chart-bar${isToday ? ' today' : ''}" style="height:${heightPct}%"></div>
        <div class="chart-bar-label">${label}</div>
      </div>
    `;
  }).join('');
}

function renderVehicleStatus(counts, total, fleetUtilizationPct) {
  const body = $('vehicleStatusBody');
  if (!total) {
    body.innerHTML = '<p class="hint" style="margin:0;">No vehicles in the fleet yet. <a href="/vehicles.html">Add your first vehicle</a>.</p>';
    return;
  }
  const colors = { Available: '#29a86a', Rented: '#f0a93a', Maintenance: '#8a94a6', 'Not Available': '#c7cedb' };
  const labels = { Available: 'Available', Rented: 'On Rent', Maintenance: 'Maintenance', 'Not Available': 'Not Available' };
  let offset = 0;
  const stops = [];
  Object.entries(counts).forEach(([key, count]) => {
    if (!count) return;
    const pct = (count / total) * 100;
    stops.push(`${colors[key]} ${offset}% ${offset + pct}%`);
    offset += pct;
  });
  const gradient = stops.length ? `conic-gradient(${stops.join(', ')})` : '#eee';

  const legend = Object.entries(counts).map(([key, count]) => {
    if (!count) return '';
    const pct = Math.round((count / total) * 100);
    return `<div class="donut-legend-item">
      <span class="donut-dot" style="background:${colors[key]}"></span>
      <span class="lname">${labels[key]}</span>
      <span class="lcount">${count} (${pct}%)</span>
    </div>`;
  }).join('');

  body.innerHTML = `
    <div class="donut-wrap">
      <div class="donut" style="background:${gradient}">
        <div class="donut-total-label"><span class="num">${total}</span><span class="lbl">Total</span></div>
      </div>
      <div class="donut-legend">${legend}</div>
    </div>
    <div class="util-callout">📈 Fleet utilisation right now: <strong>${fleetUtilizationPct}%</strong></div>
  `;
}

function renderTodaysReturns(list) {
  const body = $('todaysReturnsBody');
  if (!list || !list.length) {
    body.innerHTML = '<p class="hint" style="margin:0;">No returns due today.</p>';
    return;
  }
  body.innerHTML = list.map((r) => `
    <div class="list-row">
      <div class="list-row-icon">🛵</div>
      <div class="list-row-main">
        <div class="list-row-title">${escapeHtml(r.bikeRegNo || '-')}</div>
        <div class="list-row-sub">${escapeHtml(r.bikeModel || '')} · ${escapeHtml(r.customerName || '')}</div>
      </div>
      <div class="list-row-side">
        <div>${escapeHtml(r.returnTime || '')}</div>
        <span class="status-pill ${r.isOverdue ? 'overdue' : 'due'}">${r.isOverdue ? `Overdue ${escapeHtml(r.overdueLabel)}` : 'Due'}</span>
      </div>
      <a class="btn btn-navy" style="margin-left:10px;" href="/return-vehicle.html?rentalId=${r.id}">Return</a>
    </div>
  `).join('');
}

function renderRecentRentals(list) {
  const tbody = $('recentRentalsBodyRows');
  if (!list || !list.length) {
    tbody.innerHTML = '<tr><td colspan="6">No rentals yet.</td></tr>';
    return;
  }
  const statusLabel = { active: 'Active', 'due-today': 'Due Today', overdue: 'Overdue', returned: 'Returned' };
  const statusClass = { active: 'active', 'due-today': 'upcoming', overdue: 'overdue', returned: 'returned' };

  tbody.innerHTML = list.map((r) => `
    <tr>
      <td><span class="avatar-circle" style="background:${avatarColorFor(r.customerName)}">${escapeHtml(initials(r.customerName))}</span></td>
      <td>
        <div style="font-weight:700;">${escapeHtml(r.customerName || '-')}</div>
        <div style="font-size:0.72rem; color:var(--muted);">Agmt. ${r.serialNo}</div>
      </td>
      <td>${escapeHtml(r.bikeRegNo || '-')}</td>
      <td>${escapeHtml(r.startDate || '')} ${escapeHtml(r.startTime || '')}</td>
      <td>${escapeHtml(formatCurrency(r.totalAmount))}</td>
      <td><span class="status-pill ${statusClass[r.displayStatus] || 'active'}">${statusLabel[r.displayStatus] || 'Active'}</span></td>
    </tr>
  `).join('');
}

// ---------- Init ----------

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  setGreeting();
  loadBusinessInfo();
  loadDashboardStats();
});
