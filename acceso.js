// Cuentas de Gmail guardadas: cambiar de una a otra, añadir y quitar.
// En el móvil solo se guarda el correo y los nombres de Vinted vistos en él; nunca contraseñas ni permisos.
(function () {
  const KEY = 'cuentas-gmail';
  const clean = (l) => (Array.isArray(l) ? l : []).filter(a => a && typeof a.email === 'string' && a.email)
    .map(a => ({ email: a.email, names: Array.isArray(a.names) ? a.names.filter(n => typeof n === 'string' && n) : [] }));
  let list = clean(store.get(KEY, []));
  const save = () => store.set(KEY, list);
  const find = (email) => list.find(a => a.email === email);
  const title = (a) => a.names.join(', ') || a.email.split('@')[0];

  function render() {
    const cur = find(state.email);
    $('acc-current').textContent = cur ? title(cur) : 'Cuentas';
    const box = $('acc-list'); box.innerHTML = '';
    for (const a of list) {
      const row = document.createElement('div'), on = a.email === state.email;
      row.className = 'acc-row' + (on ? ' on' : '');
      row.innerHTML = `<button type="button" class="acc-go"${on ? ' aria-current="true"' : ''}><span class="acc-name">${escapeHtml(title(a))}</span><span class="d">${escapeHtml(a.email)}${on ? ' · conectada' : ''}</span></button><button type="button" class="mini del" aria-label="Quitar ${escapeHtml(a.email)}">✕</button>`;
      const [go, del] = row.querySelectorAll('button');
      go.onclick = () => { if (on) return close(); if (free()) { close(); login({ email: a.email }); } };
      del.onclick = () => {
        if (on && !free()) return;
        if (!confirm(`¿Quitar ${a.email} de la lista? Tus gastos y ventas no se borran.`)) return;
        if (on) logout();
        list = list.filter(x => x !== a); save(); render();
      };
      box.append(row);
    }
    if (!list.length) box.innerHTML = '<p class="muted small">Todavía no has entrado con ninguna cuenta.</p>';
  }
  const close = () => $('acc-dialog').close();
  // Si está leyendo, lo dice aquí mismo y no cambia.
  const free = () => { const w = working(); $('acc-msg').textContent = w ? WAIT : ''; return !w; };
  const open = () => { render(); $('acc-msg').textContent = ''; $('acc-dialog').showModal(); };

  // Apunta qué cuentas de Vinted escriben a ese Gmail, para reconocerlo por su nombre.
  function learn(email, names) {
    const a = find(email); if (!a) return;
    const add = [...new Set(names.map(n => String(n || '').toLowerCase()).filter(n => n && n !== email.split('@')[0]))].filter(n => !a.names.includes(n));
    if (add.length) { a.names.push(...add); save(); render(); }
  }

  $('btn-accounts').onclick = open;
  $('acc-close').onclick = close;
  $('acc-dialog').onclick = (e) => { if (e.target === $('acc-dialog')) close(); };
  $('acc-add').onclick = () => { if (free()) { close(); login({ add: true }); } };
  document.addEventListener('sesion', () => { if (!find(state.email)) { list.push({ email: state.email, names: [] }); save(); } render(); });
  document.addEventListener('salida', render);
  render();
  window.Acceso = { open, learn, get list() { return list; } };
})();
