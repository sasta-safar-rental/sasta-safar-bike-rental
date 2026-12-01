const $ = (id) => document.getElementById(id);

function showMsg(text, type) {
  $('pageMsg').innerHTML = `<div class="msg ${type}">${escapeHtml(text)}</div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('DOMContentLoaded', async () => {
  const ok = await initAuthedPage();
  if (!ok) return;

  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const b = data.business || {};
    $('bizName').value = b.name || '';
    $('bizParent').value = b.parent || '';
    $('bizTagline').value = b.tagline || '';
    $('bizAddress').value = b.address || '';
    $('bizPhone').value = b.phone || '';
    $('bizEmail').value = b.email || '';
    $('bizGstin').value = b.gstin || '';
    $('bizSignatory').value = b.authorizedSignatory || '';
    $('bankName').value = b.bankName || '';
    $('bankAccountNo').value = b.bankAccountNo || '';
    $('bankIfsc').value = b.bankIfsc || '';
    $('bankUpi').value = b.bankUpi || '';
    $('currentUsername').textContent = data.adminUsername || '';
  } catch (err) {
    showMsg('Failed to load settings.', 'error');
  }

  $('saveBizBtn').addEventListener('click', async () => {
    const payload = {
      name: $('bizName').value.trim(),
      parent: $('bizParent').value.trim(),
      tagline: $('bizTagline').value.trim(),
      address: $('bizAddress').value.trim(),
      phone: $('bizPhone').value.trim(),
      email: $('bizEmail').value.trim(),
      gstin: $('bizGstin').value.trim(),
      authorizedSignatory: $('bizSignatory').value.trim(),
    };
    try {
      const res = await fetch('/api/settings/business', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Failed to save business info');
      showMsg('Business info updated. New rental agreements will use these details.', 'success');
    } catch (err) {
      showMsg(err.message, 'error');
    }
  });

  $('saveBankBtn').addEventListener('click', async () => {
    const payload = {
      bankName: $('bankName').value.trim(),
      bankAccountNo: $('bankAccountNo').value.trim(),
      bankIfsc: $('bankIfsc').value.trim(),
      bankUpi: $('bankUpi').value.trim(),
    };
    try {
      const res = await fetch('/api/settings/business', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Failed to save bank details');
      showMsg('Bank details updated. New tax invoices will use these details.', 'success');
    } catch (err) {
      showMsg(err.message, 'error');
    }
  });

  $('changePasswordBtn').addEventListener('click', async () => {
    const currentPassword = $('currentPassword').value;
    const newPassword = $('newPassword').value;
    if (!currentPassword || !newPassword) {
      showMsg('Enter both current and new password.', 'error');
      return;
    }
    try {
      const res = await fetch('/api/settings/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to change password');
      showMsg('Password changed successfully.', 'success');
      $('currentPassword').value = '';
      $('newPassword').value = '';
    } catch (err) {
      showMsg(err.message, 'error');
    }
  });
});
