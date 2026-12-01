document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  const body = document.getElementById('customersBody');
  try {
    const res = await fetch('/api/admin/customers');
    const data = await res.json();
    const customers = data.customers || [];

    if (!customers.length) {
      body.innerHTML = '<tr><td colspan="5">No customers yet.</td></tr>';
      return;
    }

    body.innerHTML = customers.map((c) => `
      <tr class="row-clickable" data-mobile="${encodeURIComponent(c.mobile || '')}">
        <td>${escapeHtml(c.name || '-')}</td>
        <td>${escapeHtml(c.mobile || '-')}</td>
        <td>${escapeHtml(c.address || '-')}</td>
        <td>${c.rentalCount}</td>
        <td>${escapeHtml(c.lastRentalDate || '-')}</td>
      </tr>
    `).join('');

    body.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-mobile]');
      if (row) window.location.href = `/customer-detail.html?mobile=${row.dataset.mobile}`;
    });
  } catch (err) {
    body.innerHTML = '<tr><td colspan="5">Failed to load customers.</td></tr>';
  }
});
