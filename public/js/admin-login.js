fetch('/api/auth/session')
  .then((r) => r.json())
  .then((data) => { if (data.loggedIn) window.location.href = '/admin.html'; })
  .catch(() => {});

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('loginMsg');
  msg.innerHTML = '';

  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');
    try { sessionStorage.removeItem('docExpiryPopupDismissed'); } catch (e) { /* ignore */ }
    window.location.href = '/admin.html';
  } catch (err) {
    msg.innerHTML = `<div class="msg error">${err.message}</div>`;
  }
});
