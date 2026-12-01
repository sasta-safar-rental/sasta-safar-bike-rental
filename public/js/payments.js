let allEvents = [];

function formatCurrency(n) {
  return `₹${(n || 0).toLocaleString('en-IN')}`;
}

const TYPE_LABEL = { rental: 'Rental Payment', 'late-fee': 'Late Fee' };

function renderRows(events) {
  const body = document.getElementById('paymentsBody');
  if (!events.length) {
    body.innerHTML = '<tr><td colspan="8">No payments recorded yet.</td></tr>';
    return;
  }
  body.innerHTML = events.map((e) => `
    <tr>
      <td>${e.date ? new Date(e.date).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'}</td>
      <td>${escapeHtml(TYPE_LABEL[e.type] || e.type)}</td>
      <td>${escapeHtml(e.customerName || '-')}</td>
      <td>${escapeHtml(e.bikeRegNo || '-')}</td>
      <td>${e.serialNo || '-'}</td>
      <td>${escapeHtml(e.mode || '-')}</td>
      <td>${escapeHtml(formatCurrency(e.amount))}</td>
      <td>${e.gst ? formatCurrency(e.gst) : '—'}${e.customerGstin ? `<span class="gst-tag" title="Customer GSTIN ${escapeHtml(e.customerGstin)}">B2B</span>` : ''}</td>
    </tr>
  `).join('');
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  try {
    const res = await fetch('/api/payments');
    const data = await res.json();
    allEvents = data.events || [];
    renderRows(allEvents);

    const s = data.summary || {};
    document.getElementById('statTotalCollected').textContent = formatCurrency(s.totalCollected);
    document.getElementById('statThisMonth').textContent = formatCurrency(s.thisMonthCollected);
    document.getElementById('statDepositsHeld').textContent = formatCurrency(s.depositsHeld);
  } catch (err) {
    document.getElementById('paymentsBody').innerHTML = '<tr><td colspan="8">Failed to load payments.</td></tr>';
  }

  document.getElementById('searchBox').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) { renderRows(allEvents); return; }
    const filtered = allEvents.filter((ev) =>
      (ev.customerName || '').toLowerCase().includes(q) ||
      (ev.bikeRegNo || '').toLowerCase().includes(q) ||
      String(ev.serialNo || '').includes(q)
    );
    renderRows(filtered);
  });
});
