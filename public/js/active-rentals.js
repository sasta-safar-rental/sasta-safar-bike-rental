document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  const body = document.getElementById('rentalsBody');
  try {
    const res = await fetch('/api/admin/rentals');
    const data = await res.json();
    const active = (data.rentals || []).filter((r) => r.status !== 'returned');

    if (!active.length) {
      body.innerHTML = '<tr><td colspan="9">No active rentals right now.</td></tr>';
      return;
    }

    body.innerHTML = active.map((r) => `
      <tr>
        <td>${r.serialNo}</td>
        <td>${escapeHtml(r.customerName || '')}</td>
        <td>${escapeHtml(r.mobile || '')}</td>
        <td>${escapeHtml(r.bikeRegNo || '')}</td>
        <td>${escapeHtml(r.startDate || '')}</td>
        <td>${escapeHtml(r.returnDate || '')}</td>
        <td>${escapeHtml(r.totalAmount || '')}</td>
        <td>${r.isOverdue ? `<span class="status-pill overdue">Overdue ${escapeHtml(r.overdueLabel)}</span>` : '<span class="status-pill active">On Time</span>'}</td>
        <td><a class="btn btn-gold" href="/return-vehicle.html?rentalId=${r.id}">Return</a></td>
      </tr>
    `).join('');
  } catch (err) {
    body.innerHTML = '<tr><td colspan="9">Failed to load active rentals.</td></tr>';
  }
});
