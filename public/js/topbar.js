// Called explicitly by each page's own script (not a standalone
// DOMContentLoaded listener) so page scripts can await it before loading
// their own data - avoids ordering races between independent listeners.
async function initAuthedPage() {
  try {
    const res = await fetch('/api/auth/session');
    const data = await res.json();
    if (!data.loggedIn) {
      window.location.href = '/';
      return false;
    }
  } catch (err) {
    window.location.href = '/';
    return false;
  }

  const mount = document.getElementById('headerRight');
  if (mount) {
    const dateStr = new Date().toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', weekday: 'long',
    });
    mount.innerHTML = `
      <div class="topbar-search">
        <input type="text" id="globalSearch" placeholder="Search mobile no., name, vehicle no., rental no…" autocomplete="off">
        <div class="search-results" id="searchResults" hidden></div>
      </div>
      <div class="dash-date">📅 ${dateStr}</div>
      <div class="notif-bell" id="notifBell">
        🔔<span class="notif-badge" id="notifBadge" hidden></span>
        <div class="notif-dropdown" id="notifDropdown">
          <div class="notif-dropdown-header">Notifications</div>
          <div id="notifList"><p class="hint" style="margin:10px 14px;">Loading…</p></div>
        </div>
      </div>
      <div class="dash-admin" id="adminMenu">
        <span class="dash-avatar">AD</span>
        <span class="dash-admin-text">Admin<br><small>Owner</small></span>
        <div class="dash-admin-dropdown" id="adminDropdown">
          <a href="/settings.html">Settings</a>
          <a href="#" id="logoutLink">Log Out</a>
        </div>
      </div>
    `;

    document.getElementById('adminMenu').addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('notifDropdown').classList.remove('open');
      document.getElementById('adminDropdown').classList.toggle('open');
    });
    document.getElementById('notifBell').addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('adminDropdown').classList.remove('open');
      document.getElementById('notifDropdown').classList.toggle('open');
    });
    document.addEventListener('click', () => {
      const dd = document.getElementById('adminDropdown');
      const nd = document.getElementById('notifDropdown');
      if (dd) dd.classList.remove('open');
      if (nd) nd.classList.remove('open');
    });
    document.getElementById('logoutLink').addEventListener('click', async (e) => {
      e.preventDefault();
      try { sessionStorage.removeItem(DOC_POPUP_KEY); } catch (err) { /* ignore */ }
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/';
    });

    initNotifications();
    initGlobalSearch();
  }

  return true;
}

// Today (or d) as "YYYY-MM-DD" in local time. toISOString() gives the UTC
// date, which in India is still yesterday until 5:30 AM.
function localIsoDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function initNotifications() {
  fetch('/api/admin/dashboard-stats')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return;
      const list = document.getElementById('notifList');
      const badge = document.getElementById('notifBadge');
      const notifications = data.notifications || [];

      if (notifications.length) {
        badge.textContent = notifications.length;
        badge.hidden = false;
      }

      list.innerHTML = notifications.length
        ? notifications.map((n) => `
            <a class="notif-item ${escapeHtml(n.severity)}" href="${escapeHtml(n.link)}">${escapeHtml(n.message)}</a>
          `).join('')
        : '<p class="hint" style="margin:10px 14px;">No notifications right now.</p>';

      maybeShowDocExpiryPopup(data.docAlerts || [], data.docAlertDays || 30);
    })
    .catch(() => {});
}

// ---------- Vehicle document (PUCC / Insurance) expiry popup ----------
// Shown once per browser session (cleared on login/logout). If the set of
// vehicles/documents/dates changes - e.g. another vehicle falls inside the
// window - it shows again even within the same session.

const DOC_POPUP_KEY = 'docExpiryPopupDismissed';

function fmtIsoDate(iso) {
  if (!iso) return '-';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function docDaysLabel(d) {
  const days = Math.abs(d.daysLeft);
  if (d.expired) return `${d.doc} expired ${days} day${days === 1 ? '' : 's'} ago`;
  if (d.daysLeft === 0) return `${d.doc} expires today`;
  return `${d.doc}: ${days} day${days === 1 ? '' : 's'} left`;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderDocAlertCard(a) {
  const typeLabel = a.type === 'Scooter' ? 'Scooty' : (a.type || '-');
  const alerted = new Set(a.docs.map((d) => d.doc));
  const rows = [
    ['Vehicle', `${a.makeModel || '-'} · ${typeLabel}`],
    ['Colour / Fuel / Year', `${a.colour || '-'} · ${a.fuel || '-'} · ${a.year || '-'}`],
    ['PUCC Valid Till', fmtIsoDate(a.pucValidTill), alerted.has('PUCC')],
    ['Insurance Valid Till', fmtIsoDate(a.insuranceValidTill), alerted.has('Insurance')],
    ['Chassis No.', a.chassisNo || '-'],
    ['Engine No.', a.engineNo || '-'],
    ['Status', a.status === 'Rented' ? 'On Rent' : (a.status || '-')],
  ];
  if (a.renter) {
    rows.push(['Currently With', `${a.renter.name || '-'} · +91 ${a.renter.mobile || '-'} · due ${a.renter.returnDate || '-'}`]);
  }
  const docNames = a.docs.map((d) => d.doc).join(' & ');
  return `
    <div class="pucc-card ${a.anyExpired ? 'expired' : 'expiring'}">
      <div class="pucc-card-head">
        <div class="plate-badge"><span class="plate-flag">IND</span><span class="plate-no">${escapeHtml(a.registrationNo)}</span></div>
        <div class="pucc-badges">
          ${a.docs.map((d) => `<span class="pucc-days ${d.expired ? 'expired' : 'expiring'}">${docDaysLabel(d)}</span>`).join('')}
        </div>
      </div>
      <div class="pucc-rows">
        ${rows.map(([k, v, hot]) => `<div class="pucc-row${hot ? ' hot' : ''}"><span>${k}</span><strong>${escapeHtml(v)}</strong></div>`).join('')}
      </div>
      <a class="btn btn-navy pucc-update-btn" href="/vehicles.html?edit=${a.vehicleId}">Update ${docNames} date</a>
    </div>
  `;
}

function maybeShowDocExpiryPopup(alerts, alertDays) {
  if (!alerts.length) return;
  const signature = alerts
    .map((a) => `${a.vehicleId}:${a.docs.map((d) => `${d.doc}=${d.validTill}`).join(',')}`)
    .join('|');
  try {
    if (sessionStorage.getItem(DOC_POPUP_KEY) === signature) return;
  } catch (e) { /* storage unavailable - just show it */ }

  const allDocs = alerts.flatMap((a) => a.docs);
  const countOf = (doc) => allDocs.filter((d) => d.doc === doc).length;
  const expiredCount = allDocs.filter((d) => d.expired).length;
  const parts = ['PUCC', 'Insurance'].filter(countOf).map((doc) => `${countOf(doc)} ${doc}`);
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'puccAlertOverlay';
  overlay.innerHTML = `
    <div class="modal-box modal-box-wide" role="alertdialog" aria-labelledby="puccAlertTitle">
      <div class="modal-header pucc-modal-header">
        <span class="modal-icon">⚠️</span>
        <h3 id="puccAlertTitle">PUCC / Insurance Expiry Alert</h3>
        <button type="button" class="modal-close" data-pucc-close aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <p class="pucc-summary">
          ${alerts.length} vehicle${alerts.length === 1 ? '' : 's'} ${alerts.length === 1 ? 'has' : 'have'} documents expiring within ${alertDays} days
          (${parts.join(', ')})${expiredCount ? ` — <strong>${expiredCount} already expired</strong>` : ''}.
          Renew them and update the dates on the vehicle.
        </p>
        <div class="pucc-list">${alerts.map(renderDocAlertCard).join('')}</div>
      </div>
      <div class="modal-footer">
        <a class="btn btn-secondary" href="/vehicles.html">View all vehicles</a>
        <button type="button" class="btn btn-gold" data-pucc-close>OK, remind me later</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => {
    try { sessionStorage.setItem(DOC_POPUP_KEY, signature); } catch (e) { /* ignore */ }
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.querySelectorAll('[data-pucc-close]').forEach((b) => b.addEventListener('click', close));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  // Following a link also counts as acknowledging the alert.
  overlay.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
    try { sessionStorage.setItem(DOC_POPUP_KEY, signature); } catch (e) { /* ignore */ }
  }));
  document.addEventListener('keydown', onKey);
}

function initGlobalSearch() {
  const input = document.getElementById('globalSearch');
  const results = document.getElementById('searchResults');
  let allRentals = null;
  let debounceTimer = null;

  function renderResults(query) {
    const q = query.trim().toLowerCase();
    if (!q) { results.hidden = true; results.innerHTML = ''; return; }

    const matches = (allRentals || []).filter((r) => (
      (r.customerName || '').toLowerCase().includes(q)
      || (r.mobile || '').toLowerCase().includes(q)
      || (r.bikeRegNo || '').toLowerCase().includes(q)
      || String(r.serialNo || '').includes(q)
    )).slice(0, 6);

    if (!matches.length) {
      results.innerHTML = '<div class="search-empty">No matches.</div>';
    } else {
      results.innerHTML = matches.map((r) => `
        <a class="search-result-item" href="/rental-history.html?q=${encodeURIComponent(r.mobile || r.bikeRegNo || '')}">
          <strong>${escapeHtml(r.customerName || '-')}</strong>
          <span>${escapeHtml(r.bikeRegNo || '-')} · Agmt. ${r.serialNo}</span>
        </a>
      `).join('') + `<a class="search-view-all" href="/rental-history.html?q=${encodeURIComponent(query.trim())}">View all results →</a>`;
    }
    results.hidden = false;
  }

  input.addEventListener('focus', () => {
    if (!allRentals) {
      fetch('/api/admin/rentals')
        .then((r) => r.json())
        .then((data) => { allRentals = data.rentals || []; })
        .catch(() => { allRentals = []; });
    }
  });

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const query = input.value;
    debounceTimer = setTimeout(() => renderResults(query), 200);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) {
      window.location.href = `/rental-history.html?q=${encodeURIComponent(input.value.trim())}`;
    }
  });

  document.addEventListener('click', (e) => {
    if (!results.contains(e.target) && e.target !== input) results.hidden = true;
  });
}
