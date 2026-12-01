async function loadReport(period) {
  document.getElementById('incomePanelTitle').textContent = `INCOME — ${period.toUpperCase()}`;
  try {
    const res = await fetch(`/api/reports/summary?period=${period}`);
    const data = await res.json();

    document.getElementById('statTotalRentals').textContent = data.totalRentals;
    document.getElementById('statTotalRevenue').textContent = `₹${(data.totalRevenue || 0).toLocaleString('en-IN')}`;

    const seriesBody = document.getElementById('incomeSeries');
    if (!data.series || !data.series.length) {
      seriesBody.innerHTML = '<p class="hint" style="margin:0;">No rentals recorded yet.</p>';
    } else {
      const max = Math.max(...data.series.map((s) => s.amount), 1);
      seriesBody.innerHTML = data.series.map((s) => `
        <div class="list-row" style="display:block; padding:8px 0;">
          <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:4px;">
            <span>${escapeHtml(s.date)}</span><strong>₹${s.amount.toLocaleString('en-IN')}</strong>
          </div>
          <div style="background:var(--bg); border-radius:6px; height:8px; overflow:hidden;">
            <div style="background:var(--gold); height:100%; width:${(s.amount / max) * 100}%;"></div>
          </div>
        </div>
      `).join('');
    }

    const topBody = document.getElementById('topVehicles');
    if (!data.topVehicles || !data.topVehicles.length) {
      topBody.innerHTML = '<p class="hint" style="margin:0;">No rentals recorded yet.</p>';
    } else {
      topBody.innerHTML = data.topVehicles.map((v, i) => `
        <div class="list-row">
          <div class="list-row-icon">${i + 1}</div>
          <div class="list-row-main">
            <div class="list-row-title">${escapeHtml(v.registrationNo)}</div>
          </div>
          <div class="list-row-side"><strong>${v.count}</strong> rental${v.count > 1 ? 's' : ''}</div>
        </div>
      `).join('');
    }
  } catch (err) {
    document.getElementById('incomeSeries').innerHTML = '<p class="hint" style="margin:0;">Failed to load report.</p>';
  }
}

function formatRupees(n) {
  return `₹${(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatMonth(key) {
  const [y, m] = key.split('-');
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

async function loadGstReport() {
  const body = document.getElementById('gstBody');
  try {
    const res = await fetch('/api/reports/gst');
    const data = await res.json();
    const t = data.totals || {};
    document.getElementById('statOutputGst').textContent = formatRupees(t.outputGst);
    document.getElementById('statInputGst').textContent = formatRupees(t.inputGst);
    document.getElementById('statGstPaid').textContent = formatRupees(t.gstPaid);
    document.getElementById('statGstBalance').textContent = formatRupees(t.balance);

    if (!data.rows || !data.rows.length) {
      body.innerHTML = '<tr><td colspan="8">No GST activity yet.</td></tr>';
      return;
    }
    body.innerHTML = data.rows.slice().reverse().map((r) => `
      <tr>
        <td>${formatMonth(r.month)}</td>
        <td>${formatRupees(r.outputGst)}</td>
        <td>${formatRupees(r.inputGst)}</td>
        <td>${formatRupees(r.creditBroughtForward)}</td>
        <td><strong>${formatRupees(r.netPayable)}</strong></td>
        <td>${formatRupees(r.creditCarriedForward)}</td>
        <td>${formatRupees(r.gstPaid)}</td>
        <td style="color:${r.balance > 0 ? 'var(--danger)' : 'var(--success)'}; font-weight:700;">${formatRupees(r.balance)}</td>
      </tr>
    `).join('');
  } catch (err) {
    body.innerHTML = '<tr><td colspan="8">Failed to load GST report.</td></tr>';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  loadReport('daily');
  loadGstReport();

  document.querySelectorAll('.toggle-btn[data-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.toggle-btn[data-period]').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      loadReport(btn.dataset.period);
    });
  });
});
