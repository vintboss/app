// Paquetes por recoger (InPost, Vinted Go, SEUR, Correos y otras) de todas las cuentas, agrupados por tienda.
// Se guarda solo en este móvil (localStorage). Los correos no dicen si ya lo has recogido: lo marca cada uno.
(function () {
  const KEY = 'recogidas', DAY = 864e5;
  const LOOKBACK = 30;  // días de correo que se leen
  const KEEP = 10;      // días que sigue a la vista un paquete con el plazo pasado
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const okDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const str = (x) => (typeof x === 'string' ? x : '');
  const num = (x) => (Number.isFinite(x) ? x : 0);

  function clean(d) {
    const out = {};
    if (isObj(d)) for (const [id, p] of Object.entries(d)) {
      if (!isObj(p)) continue;
      out[id] = {
        carrier: str(p.carrier), num: str(p.num), code: str(p.code), how: str(p.how), shop: str(p.shop), addr: str(p.addr),
        item: str(p.item), hours: str(p.hours), lost: p.lost === true, approx: p.approx === true, due: okDay(p.due) ? p.due : '',
        email: str(p.email), seen: num(p.seen), back: num(p.back), done: num(p.done),
      };
    }
    return out;
  }
  let data = clean(store.get(KEY, null)), busy = false;

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch { error('No se ha podido guardar en este móvil.'); return false; }
  }

  // ---------- correos -> paquetes ----------
  // El aviso más nuevo manda. Uno de "se ha devuelto" quita el paquete de la lista.
  function add(list, email) {
    const before = new Set(Object.keys(data).filter(id => visible(data[id])));
    for (const m of [...list].sort((a, b) => a.date - b.date)) {
      const id = m.carrier + ':' + m.num, old = data[id];
      if (m.got) { // la empresa avisa de que ya está recogido
        if (old?.shop && !old.back) { if (!old.done) old.done = m.date; } else data[id] = { carrier: m.carrier, num: m.num, email, ...old, back: m.date, seen: Math.max(m.date, old?.seen || 0) };
        continue;
      }
      if (m.back) {
        data[id] = { carrier: m.carrier, num: m.num, email, ...old, back: m.date, seen: Math.max(m.date, old?.seen || 0) };
        continue;
      }
      if (old && old.seen >= m.date) { if (!old.shop) data[id] = { ...m, email, ...old, shop: m.shop, addr: m.addr, code: m.code }; continue; }
      data[id] = { ...old, carrier: m.carrier, num: m.num, code: m.code || (m.fresh ? '' : old?.code) || '', how: m.how || '', shop: m.shop, addr: m.addr,
        item: m.item || old?.item || '', hours: m.hours || old?.hours || '', lost: m.lost, due: m.due || (m.fresh ? '' : old?.due) || '', approx: m.due ? !!m.approx : !!old?.approx, email, seen: m.date, back: 0, done: old?.done || 0 };
    }
    const limit = Date.now() - 90 * DAY;
    for (const id of Object.keys(data)) if (data[id].seen < limit) delete data[id];
    return Object.keys(data).filter(id => visible(data[id]) && !before.has(id)).length;
  }

  // ---------- lista ----------
  const today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const left = (p) => (p.due ? Math.round((Date.parse(p.due + 'T00:00:00Z') - today()) / DAY) : null);
  const visible = (p) => p.shop && !p.back && !p.done && (left(p) === null ? p.seen > Date.now() - LOOKBACK * DAY : left(p) >= -KEEP);
  const urgency = (p) => (left(p) === null ? 999 : left(p));
  // Misma calle y número = misma tienda, aunque cada empresa la escriba a su manera.
  const place = (p) => p.addr.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b\d{5}\b/g, '').replace(/(\d)[a-z]\b/g, '$1').replace(/[^a-z0-9]/g, '') || p.shop.toLowerCase();

  function when(p) {
    const n = left(p), d = p.due.slice(5).split('-').reverse().join('/');
    if (n === null) return ['El aviso no dice el plazo: ve cuanto antes', 'soon'];
    if (n < 0) return [`El plazo acabó el ${d}: pregunta si aún lo tienen`, 'late'];
    if (n === 0) return ['Hoy es el último día', 'late'];
    const q = n === 1 ? 'Queda 1 día' : `Quedan ${n} días`;
    return [p.approx ? `${q} más o menos (${d}). Mejor ve antes` : `${q} (hasta el ${d})`, n <= 3 ? 'soon' : ''];
  }

  function card(id, p) {
    const el = document.createElement('div'); el.className = 'pick';
    const [txt, cls] = when(p);
    el.innerHTML = `<div class="pick-top"><span class="code${p.code ? '' : ' txt'}">${escapeHtml(p.code || p.how || 'Código en el correo')}</span><button type="button" class="got">Ya lo tengo</button></div>
      <p class="due ${cls}">${escapeHtml(txt)}</p>
      ${p.item ? `<p class="pick-item">${escapeHtml(p.item)}</p>` : ''}
      ${p.lost && cls !== 'late' ? '<p class="due soon">Si no lo recoges a tiempo, lo pierdes.</p>' : ''}
      <p class="muted small">${escapeHtml([p.carrier, p.num, p.email].filter(Boolean).join(' · '))}</p>`;
    el.querySelector('.got').onclick = () => { p.done = Date.now(); save(); render(); };
    return el;
  }

  function render() {
    const all = Object.entries(data), open = all.filter(([, p]) => visible(p));
    const shops = new Map();
    for (const e of open) { const k = place(e[1]); if (!shops.has(k)) shops.set(k, []); shops.get(k).push(e); }
    const groups = [...shops.values()].map(g => g.sort((a, b) => urgency(a[1]) - urgency(b[1]))).sort((a, b) => urgency(a[0][1]) - urgency(b[0][1]));
    const box = $('pick-list'); box.innerHTML = '';
    for (const g of groups) {
      const p = g[0][1], hours = g.map(e => e[1].hours).find(Boolean), sec = document.createElement('section');
      sec.className = 'card';
      sec.innerHTML = `<h2 class="split"><span>${escapeHtml(p.shop)}</span><span>${g.length}</span></h2><p class="muted small">${escapeHtml(p.addr)}${hours ? '<br>' + escapeHtml(hours) : ''}</p>`;
      g.forEach(([id, x]) => sec.append(card(id, x)));
      box.append(sec);
    }
    if (!groups.length) box.innerHTML = '<section class="card"><p class="muted">No hay paquetes por recoger.</p></section>';
    $('pick-count').textContent = open.length ? `${open.length} paquete(s) en ${groups.length} tienda(s). Lleva el DNI.` : '';

    const done = all.filter(([, p]) => p.done && p.done > Date.now() - LOOKBACK * DAY).sort((a, b) => b[1].done - a[1].done);
    show('pick-done', done.length > 0); $('pick-done-list').innerHTML = '';
    for (const [, p] of done) {
      const el = document.createElement('div'); el.className = 'mov';
      el.innerHTML = `<span class="mt"><span class="name2">${escapeHtml(p.item || p.shop)}</span><span class="d">${escapeHtml(p.carrier + ' · ' + p.num)}</span></span><button type="button" class="link">Deshacer</button>`;
      el.querySelector('button').onclick = () => { p.done = 0; save(); render(); };
      $('pick-done-list').append(el);
    }
  }

  // ---------- leer Gmail ----------
  const who = () => { show('pick-who', !!state.email); $('pick-email').textContent = state.email || ''; };
  async function read() {
    if (busy) return;
    busy = true; $('btn-read-picks').disabled = true; show('pick-warn', false);
    const email = state.email;
    try {
      $('pick-msg').textContent = 'Buscando avisos…';
      const r = await Gmail.findPickups(Date.now() - LOOKBACK * DAY, (d, n) => { $('pick-msg').textContent = `Leyendo avisos… ${d} de ${n}`; });
      const added = add(r.picks, email), ok = save();
      render();
      $('pick-msg').textContent = ok ? `${email}: ${added} paquete(s) nuevo(s).` : '';
      if (r.bad.length) {
        show('pick-warn', true);
        $('pick-warn').textContent = 'No he podido leer estos avisos, míralos en tu correo: ' + r.bad.map(b => `${b.subject} (${fmtDate(b.date)})`).join('; ');
      }
    } catch (e) { $('pick-msg').textContent = ''; error('Error al leer las recogidas: ' + e.message); }
    finally { busy = false; $('btn-read-picks').disabled = false; }
  }
  document.addEventListener('sesion', () => { if (!DEMO) { who(); read(); } });
  $('btn-read-picks').onclick = () => { error(''); if (state.email) read(); else login(); };
  $('btn-pick-switch').onclick = () => Acceso.open();
  document.addEventListener('salida', () => { $('pick-msg').textContent = ''; show('pick-warn', false); who(); });
  document.querySelector('.tabs [data-tab=recogidas]').addEventListener('click', () => { who(); render(); });

  render();
  window.Recogidas = { add, render, read, get data() { return data; } };
})();
