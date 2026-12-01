const SIDEBAR_NAV = [
  {
    section: 'MAIN',
    items: [
      { page: 'dashboard', href: '/admin.html', icon: '🏠', label: 'Dashboard' },
      { page: 'new-rental', href: '/new-rental.html', icon: '➕', label: 'New Rental' },
      { page: 'active-rentals', href: '/active-rentals.html', icon: '🏍️', label: 'Active Rentals', badgeKey: 'activeRentals' },
      { page: 'return-vehicle', href: '/return-vehicle.html', icon: '↩️', label: 'Return Vehicle', badgeKey: 'todayReturnsCount' },
    ],
  },
  {
    section: 'MANAGE',
    items: [
      { page: 'vehicles', href: '/vehicles.html', icon: '🛵', label: 'Vehicles' },
      { page: 'customers', href: '/customers.html', icon: '👥', label: 'Customers' },
      { page: 'rental-history', href: '/rental-history.html', icon: '📋', label: 'Rental History' },
    ],
  },
  {
    section: 'ACCOUNTS',
    items: [
      { page: 'payments', href: '/payments.html', icon: '₹', label: 'Payments' },
      { page: 'expenses', href: '/expenses.html', icon: '💳', label: 'Expenses' },
      { page: 'reports', href: '/reports.html', icon: '📊', label: 'Reports & GST' },
      { page: 'settings', href: '/settings.html', icon: '⚙️', label: 'Settings' },
    ],
  },
];

function renderSidebar() {
  const mount = document.getElementById('sidebarMount');
  if (!mount) return;
  mount.classList.add('sidebar');

  const activePage = document.body.dataset.page || '';

  const sectionsHtml = SIDEBAR_NAV.map((section) => `
    <div class="sb-section-label">${section.section}</div>
    ${section.items.map((item) => `
      <a href="${item.href}" class="sb-link${item.page === activePage ? ' active' : ''}" data-badge-key="${item.badgeKey || ''}">
        <span class="sb-icon">${item.icon}</span>
        <span class="sb-label">${item.label}</span>
        ${item.badgeKey ? '<span class="sb-badge" hidden></span>' : ''}
      </a>
    `).join('')}
  `).join('');

  mount.innerHTML = `
    <div class="sb-logo">
      <div class="sb-logo-icon">🏍️</div>
      <div class="sb-logo-text">SASTA SAFAR</div>
      <div class="sb-logo-sub">BIKE RENTAL</div>
    </div>
    <nav class="sb-nav">${sectionsHtml}</nav>
    <div class="sb-contact" id="sbContact">
      <div class="sb-contact-row">📍 <span id="sbAddress">Loading…</span></div>
      <div class="sb-contact-row">📞 <span id="sbPhone"></span></div>
      <div class="sb-contact-row">✉️ <span id="sbEmail"></span></div>
      <div class="sb-contact-row">🧾 GSTIN: <span id="sbGstin"></span></div>
    </div>
  `;

  fetch('/api/settings')
    .then((r) => r.json())
    .then((data) => {
      const b = data.business || {};
      const el = (id) => document.getElementById(id);
      if (el('sbAddress')) el('sbAddress').textContent = b.address || '';
      if (el('sbPhone')) el('sbPhone').textContent = b.phone || '';
      if (el('sbEmail')) el('sbEmail').textContent = b.email || '';
      if (el('sbGstin')) el('sbGstin').textContent = b.gstin || '';
    })
    .catch(() => {});

  fetch('/api/admin/dashboard-stats')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return;
      const badgeValues = { activeRentals: data.activeRentals, todayReturnsCount: data.todayReturnsCount };
      mount.querySelectorAll('.sb-link[data-badge-key]').forEach((link) => {
        const key = link.dataset.badgeKey;
        if (!key) return;
        const value = badgeValues[key];
        const badge = link.querySelector('.sb-badge');
        if (!badge || !value) return;
        badge.textContent = value;
        badge.hidden = false;
      });
    })
    .catch(() => {});
}

document.addEventListener('DOMContentLoaded', renderSidebar);
