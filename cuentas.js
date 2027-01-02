// Cuentas del negocio: gastos (lotes y material), ventas y resumen.
// Todo se guarda solo en este móvil (localStorage). Importes en céntimos para no arrastrar decimales.
(function () {
  const KEY = 'cuentas';
  const empty = () => ({ v: 2, expenses: [], sales: [], completed: [], ignored: [], sync: {} });
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

  let data, month = 'all';

  // ---------- datos ----------
  const okDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const okCents = (n) => Number.isInteger(n) && n > 0;
  function clean(d) {
    if (!isObj(d) || !Array.isArray(d.expenses) || !Array.isArray(d.sales)) return null;
    const str = (x) => (typeof x === 'string' ? x : '');
    const okSales = (a) => (Array.isArray(a) ? a : []).filter(s => isObj(s) && okDate(s.date) && okCents(s.cents))
      .map(s => ({ id: str(s.id) || newId(), tx: str(s.tx), account: str(s.account), title: str(s.title), cents: s.cents, date: s.date }));
    const sales = okSales(d.sales), old = d.v !== 2, byTx = (s) => /^\d+$/.test(s.tx);
    return {
      v: 2,
      expenses: d.expenses.filter(e => isObj(e) && okDate(e.date) && okCents(e.cents) && (e.type === 'lote' || e.type === 'material'))
        .map(e => ({ id: str(e.id) || newId(), type: e.type, kind: str(e.kind), note: str(e.note), cents: e.cents, date: e.date })),
      // Antes se contaban las completadas; ahora, las pagadas. Las antiguas se apartan para no sumar dos veces la misma venta.
      sales: old ? sales.filter(s => !byTx(s)) : sales,
      completed: old ? sales.filter(byTx) : okSales(d.completed),
      ignored: Array.isArray(d.ignored) ? d.ignored.filter(x => typeof x === 'string') : [],
      sync: !old && isObj(d.sync) ? d.sync : {},
    };
  }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // Devuelve false si el móvil no ha podido guardar: nunca se da por guardado algo que no lo está.
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch { error('No se ha podido guardar en este móvil. No cierres la app y haz una copia de seguridad.'); return false; }
  }

  // "29", "29,5", "29.50", "1.234,50" -> céntimos (o null)
  function parseMoney(s) {
    let t = String(s).replace(/[€\s\u00a0]/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replace(/\./g, '');
    t = t.replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
    const c = Math.round(parseFloat(t) * 100);
    return c > 0 ? c : null;
  }
  function eur(c) {
    const a = Math.abs(c), int = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (c < 0 ? '−' : '') + int + ',' + pad(a % 100) + ' €';
  }
  const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const showDay = (s) => s.split('-').reverse().join('/');
  const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const showMonth = (m) => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
  const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const toDate = (s) => new Date(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8));
  const monday = (s) => { const d = toDate(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dayStr(d); };
  const sum = (arr) => arr.reduce((t, x) => t + x.cents, 0);
  const newest = (a, b) => b.date.localeCompare(a.date);

  // Después de definir las funciones de arriba: clean() las necesita.
  const saved = store.get(KEY, null);
  data = clean(saved) || empty();
  // Si lo guardado no se entiende, se aparta una copia en vez de machacarlo.
  if (saved && !clean(saved)) store.set(KEY + ':apartado', saved);

  // ---------- pestañas ----------
  function tab(name) {
    document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + name; });
    document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false'));
    error(''); window.scrollTo(0, 0);
    if (name === 'ventas') syncAccount();
    if (name !== 'etiquetas') render();
  }
  document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => tab(b.dataset.tab); });

  // ---------- gastos ----------
  function row(title, sub, cents, sign, onDelete) {
    const el = document.createElement('div'); el.className = 'mov';
    el.innerHTML = `<span class="mt"><span class="name2">${escapeHtml(title)}</span><span class="d">${escapeHtml(sub)}</span></span><b>${sign}${eur(cents)}</b><button type="button" class="mini del" aria-label="Borrar">✕</button>`;
    el.querySelector('button').onclick = () => { if (confirm(`¿Borrar "${title}" de ${eur(cents)}?`)) { onDelete(); save(); render(); } };
    return el;
  }
  function fill(id, rows, emptyText) {
    const box = $(id); box.innerHTML = '';
    if (!rows.length) { box.innerHTML = `<p class="muted small">${emptyText}</p>`; return; }
    rows.forEach(r => box.append(r));
  }
  function addExpense(type, amountId, dateId, extra) {
    error('');
    const cents = parseMoney($(amountId).value), date = $(dateId).value;
    if (!cents) return error('Escribe un importe válido, por ejemplo 300 o 12,50.');
    if (!okDate(date)) return error('Elige la fecha.');
    data.expenses.push({ id: newId(), type, kind: '', note: '', cents, date, ...extra });
    const ok = save();
    if (ok) $(amountId).value = '';
    render();
    return ok;
  }
  $('btn-add-lot').onclick = () => { if (addExpense('lote', 'lot-amount', 'lot-date', { note: $('lot-note').value.trim() })) $('lot-note').value = ''; };
  $('btn-add-mat').onclick = () => {
    const kind = $('mat-kind').value.trim();
    if (!kind) return error('Escribe qué es, por ejemplo bolsas o celo.');
    if (addExpense('material', 'mat-amount', 'mat-date', { kind })) $('mat-kind').value = '';
  };

  // ---------- ventas ----------
  function addMailSales(found) {
    const known = new Set([...data.sales.map(s => s.tx).filter(Boolean), ...data.ignored]);
    let added = 0;
    for (const s of found) {
      if (known.has(s.tx)) continue;
      known.add(s.tx);
      data.sales.push({ id: newId(), tx: s.tx, account: s.account, title: s.title, cents: s.cents, date: dayStr(new Date(s.date)) });
      added++;
    }
    return added;
  }
  const defaultSince = (email) => {
    const last = data.sync[email];
    // Dos días de margen: las repetidas se descartan por su número de transacción.
    if (last) return dayStr(new Date(last - 2 * 864e5));
    // La primera vez, desde el mes pasado (o desde donde ya llegaban las ventas antiguas).
    const d = new Date();
    return [dayStr(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ...data.completed.map(s => s.date)].sort()[0];
  };
  // Cuenta conectada y desde cuándo leer (sigue donde se quedó esa cuenta).
  function syncAccount() {
    show('sales-who', !!state.email); $('sales-email').textContent = state.email;
    $('sales-since').value = defaultSince(state.email);
  }
  $('btn-switch').onclick = () => Acceso.open();
  document.addEventListener('salida', () => { $('sales-msg').textContent = ''; syncAccount(); });
  // Al iniciar sesión (en cualquier pestaña) las ventas se leen solas.
  let chosen = null;
  document.addEventListener('sesion', () => {
    if (DEMO) return;
    syncAccount();
    if (chosen) { $('sales-since').value = chosen; chosen = null; }
    readSales();
  });
  $('btn-read-sales').onclick = () => {
    error('');
    if (state.email) return readSales();
    const typed = $('sales-since').value;
    chosen = typed === defaultSince('') ? null : typed;
    login();
  };
  async function readSales() {
    $('sales-msg').textContent = '';
    const v = $('sales-since').value, email = state.email;
    if (!okDate(v)) return error('Elige desde qué fecha leer.');
    const since = new Date(v + 'T00:00:00').getTime(), started = Date.now();
    $('btn-read-sales').disabled = true;
    try {
      $('sales-msg').textContent = 'Buscando ventas…';
      const known = new Set([...data.sales.map(s => s.tx), ...data.ignored]);
      const r = await Gmail.findSales(since, (d, n) => { $('sales-msg').textContent = `Leyendo ventas… ${d} de ${n}` + (n > 150 ? '. Son muchas: puede tardar unos minutos, no cierres la app.' : ''); }, known);
      const added = addMailSales(r.sales);
      Acceso.learn(email, r.sales.map(s => s.account));
      if (!r.bad.length) data.sync[email] = started;
      const ok = save();
      render();
      $('sales-msg').textContent = ok ? `${added} venta(s) nueva(s) de ${email}. ${r.had + r.sales.length - added} ya estaban.` : '';
      if (r.bad.length) error(`${r.bad.length} correo(s) de venta no se han podido leer y NO están sumados: ` + r.bad.slice(0, 5).map(b => fmtDate(b.date)).join(', ') + (r.bad.length > 5 ? '…' : '') + '. Apúntalos a mano.');
    } catch (e) {
      // Lo que ya se había leído se guarda: al repetir, sigue por donde iba.
      const kept = addMailSales(e.sales || []);
      if (kept) { Acceso.learn(email, e.sales.map(s => s.account)); save(); render(); }
      $('sales-msg').textContent = ''; error('Error al leer las ventas: ' + e.message + (kept ? `. He guardado las ${kept} que ya había leído; pulsa «Leer ventas» para seguir.` : ''));
    }
    finally { $('btn-read-sales').disabled = false; }
  }
  $('btn-add-sale').onclick = () => {
    error('');
    const cents = parseMoney($('sale-amount').value), date = $('sale-date').value;
    if (!cents) return error('Escribe un importe válido, por ejemplo 29 o 32,50.');
    if (!okDate(date)) return error('Elige la fecha.');
    data.sales.push({ id: newId(), tx: '', account: $('sale-account').value.trim().toLowerCase(), title: 'Apuntado a mano', cents, date });
    if (save()) $('sale-amount').value = '';
    render();
  };

  // ---------- gráfico de facturación ----------
  let chartMode = 'day', chartSel = null, chartOnly = null;
  // Cada cuenta tiene siempre el mismo color: el de su orden de llegada. De la novena en adelante van juntas.
  function chartAccounts() {
    const names = [...new Set(data.sales.map(s => s.account).filter(Boolean))], list = names.slice(0, 8).map((a, i) => ({ name: a, color: `var(--s${i + 1})` }));
    const of = new Map(list.map(a => [a.name, a]));
    const extra = (name, hit) => { if (data.sales.some(s => hit(s.account))) list.push({ name, color: 'var(--muted)', hit }); };
    extra('Otras cuentas', a => a && !of.has(a)); extra('Sin cuenta', a => !a);
    return { list, find: (a) => of.get(a) || list.find(x => x.hit && x.hit(a)) };
  }
  function drawChart() {
    const now = new Date(), Y = now.getFullYear(), M = now.getMonth(), D = now.getDate(), periods = [];
    if (chartMode === 'day') for (let i = 13; i >= 0; i--) {
      const d = new Date(Y, M, D - i), k = dayStr(d), name = WEEKDAYS[d.getDay()];
      periods.push({ k, label: `${name[0]}<br>${d.getDate()}`, name: i ? `${name} ${showDay(k)}` : 'Hoy' });
    } else if (chartMode === 'week') for (let i = 7; i >= 0; i--) {
      const k = monday(dayStr(new Date(Y, M, D - 7 * i))), e = toDate(k); e.setDate(e.getDate() + 6);
      periods.push({ k, label: `${+k.slice(8)}/${+k.slice(5, 7)}`, name: i ? `Del ${showDay(k).slice(0, 5)} al ${showDay(dayStr(e)).slice(0, 5)}` : 'Esta semana' });
    } else for (let i = 5; i >= 0; i--) {
      const k = dayStr(new Date(Y, M - i, 1)).slice(0, 7);
      periods.push({ k, label: MONTHS[+k.slice(5) - 1].slice(0, 3), name: showMonth(k) });
    }
    const keyOf = { day: d => d, week: monday, month: d => d.slice(0, 7) }[chartMode];
    const accs = chartAccounts();
    if (!accs.list.some(a => a.name === chartOnly)) chartOnly = null;
    const by = new Map(periods.map(p => [p.k, Object.assign(p, { c: 0, n: 0, parts: new Map(accs.list.map(a => [a, { c: 0, n: 0 }])) })]));
    for (const s of data.sales) {
      const p = by.get(keyOf(s.date)), a = accs.find(s.account); if (!p) continue;
      const q = p.parts.get(a); q.c += s.cents; q.n++;
      if (!chartOnly || a.name === chartOnly) { p.c += s.cents; p.n++; }
    }
    const shown = accs.list.filter(a => !chartOnly || a.name === chartOnly);
    // Escala redonda: siempre empieza en 0 y tiene como mucho 4 tramos.
    const max = Math.max(...periods.map(p => p.c), 1000);
    let step = 500; for (const f of [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000]) { if (step * 4 >= max) break; step = f; }
    const top = Math.ceil(max / step) * step, ticks = [];
    for (let t = 0; t <= top; t += step) ticks.push(t);
    const sel = by.get(chartSel) || periods[periods.length - 1];
    $('chart-when').textContent = `${sel.name} · ${sel.n} venta${sel.n === 1 ? '' : 's'}`; $('chart-value').textContent = eur(sel.c);
    document.querySelectorAll('#chart-mode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === chartMode));
    $('chart').innerHTML = `<div class="plot">${ticks.map(t => `<i class="grid" style="bottom:${t / top * 100}%"><span>${eur(t).replace(',00', '')}</span></i>`).join('')}
      <div class="bars">${periods.map(p => `<button type="button" data-k="${p.k}" aria-pressed="${p === sel}" title="${p.name}: ${eur(p.c)}" aria-label="${p.name}: ${eur(p.c)}, ${p.n} ventas">${shown.filter(a => p.parts.get(a).c).reverse().map(a => `<i style="height:${p.parts.get(a).c / top * 100}%;background:${a.color}"></i>`).join('')}</button>`).join('')}</div></div>
      <div class="xlab">${periods.map(p => `<span${p === sel ? ' class="on"' : ''}>${p.label}</span>`).join('')}</div>`;
    // Leyenda con lo de cada cuenta en la barra elegida. Al tocar una cuenta se ve sola.
    $('chart-accounts').innerHTML = accs.list.map((a, i) => { const q = sel.parts.get(a);
      return `<button type="button" data-i="${i}" aria-pressed="${a.name === chartOnly}" class="${chartOnly && a.name !== chartOnly ? 'off' : ''}"><i style="background:${a.color}"></i><span>${escapeHtml(a.name)}<small>${q.n} venta${q.n === 1 ? '' : 's'}</small></span><b>${eur(q.c)}</b></button>`; }).join('');
    $('chart-accounts').querySelectorAll('button').forEach(b => { b.onclick = () => { const a = accs.list[b.dataset.i].name; chartOnly = chartOnly === a ? null : a; drawChart(); $('chart-accounts').querySelector(`[data-i="${b.dataset.i}"]`).focus({ preventScroll: true }); }; });
    show('chart-hint', accs.list.length > 1); $('chart-hint').textContent = chartOnly ? `Solo ${chartOnly}. Tócala otra vez para ver todas.` : 'Toca una cuenta para verla sola.';
    $('chart').querySelectorAll('.bars button').forEach(b => { b.onclick = () => { chartSel = b.dataset.k; drawChart(); $('chart').querySelector(`[data-k="${chartSel}"]`).focus({ preventScroll: true }); }; });
  }
  document.querySelectorAll('#chart-mode button').forEach(b => { b.onclick = () => { chartMode = b.dataset.mode; chartSel = null; drawChart(); }; });

  // ---------- resumen ----------
  const inMonth = (x) => month === 'all' || x.date.startsWith(month);
  function render() {
    const lots = data.expenses.filter(e => e.type === 'lote').sort(newest);
    const mats = data.expenses.filter(e => e.type === 'material').sort(newest);
    const dropExp = (e) => () => { data.expenses = data.expenses.filter(x => x !== e); };
    fill('lot-list', lots.map(e => row(e.note || 'Lote', showDay(e.date), e.cents, '−', dropExp(e))), 'Todavía no hay lotes.');
    fill('mat-list', mats.map(e => row(e.kind || 'Material', showDay(e.date) + (e.note ? ' · ' + e.note : ''), e.cents, '−', dropExp(e))), 'Todavía no hay gastos de material.');
    // Sugerencias: lo que cada uno ya ha escrito antes.
    $('mat-used').innerHTML = [...new Set(mats.map(e => e.kind).filter(Boolean))].map(k => `<option value="${escapeHtml(k)}">`).join('');
    $('lot-total').textContent = eur(sum(lots)); $('mat-total').textContent = eur(sum(mats));

    const sales = [...data.sales].sort(newest);
    $('sale-total').textContent = eur(sum(sales)); $('sale-count').textContent = `${sales.length}`;
    const now = new Date(), today = dayStr(now), yesterday = dayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    const tile = (id, arr) => { $(id).textContent = eur(sum(arr)); $(id + '-n').textContent = `${arr.length} venta${arr.length === 1 ? '' : 's'}`; };
    tile('now-day', sales.filter(s => s.date === today));
    tile('now-week', sales.filter(s => monday(s.date) === monday(today)));
    tile('now-month', sales.filter(s => s.date.slice(0, 7) === today.slice(0, 7)));
    drawChart();
    // Ventas agrupadas por día, con lo facturado cada día.
    const rows = []; let day = '';
    for (const s of sales.slice(0, 100)) {
      if (s.date !== day) {
        day = s.date;
        const all = sales.filter(x => x.date === day), h = document.createElement('div'); h.className = 'dayhead';
        h.innerHTML = `<span>${day === today ? 'Hoy' : day === yesterday ? 'Ayer' : WEEKDAYS[toDate(day).getDay()]} ${showDay(day)} <span class="muted small">${all.length}</span></span><b>${eur(sum(all))}</b>`;
        rows.push(h);
      }
      rows.push(row(s.title || 'Venta', s.account, s.cents, '+', () => {
        data.sales = data.sales.filter(x => x !== s); if (s.tx) data.ignored.push(s.tx);
      }));
    }
    fill('sale-list', rows, 'Todavía no hay ventas.');
    const weeks = new Map();
    for (const s of sales) { const w = monday(s.date), a = weeks.get(w) || { n: 0, c: 0 }; a.n++; a.c += s.cents; weeks.set(w, a); }
    $('by-week').innerHTML = [...weeks].slice(0, 12).map(([w, t]) => { const e = toDate(w); e.setDate(e.getDate() + 6);
      return `<div class="line"><span>${showDay(w).slice(0, 5)} – ${showDay(dayStr(e)).slice(0, 5)}<span class="d">${t.n} venta${t.n === 1 ? '' : 's'}</span></span><b>${eur(t.c)}</b></div>`;
    }).join('') || '<p class="muted small">Todavía no hay ventas.</p>';
    show('sale-more', sales.length > 100);

    const months = [...new Set([...data.expenses, ...data.sales].map(x => x.date.slice(0, 7)))].sort().reverse();
    if (month !== 'all' && !months.includes(month)) month = 'all';
    $('month').innerHTML = '<option value="all">Todo el tiempo</option>' + months.map(m => `<option value="${m}">${showMonth(m)}</option>`).join('');
    $('month').value = month;

    const S = data.sales.filter(inMonth), L = sum(lots.filter(inMonth)), M = sum(mats.filter(inMonth)), V = sum(S), B = V - L - M;
    $('sum-sales').textContent = eur(V); $('sum-lots').textContent = eur(-L); $('sum-mats').textContent = eur(-M);
    $('sum-profit').textContent = eur(B); $('sum-profit').className = B < 0 ? 'neg' : 'pos';
    $('sum-x').textContent = month === 'all' && L ? `Has vendido x${(V / L).toFixed(1).replace('.', ',')} lo que te han costado los lotes.` : '';

    const by = new Map();
    for (const s of S) { const a = by.get(s.account) || { n: 0, c: 0 }; a.n++; a.c += s.cents; by.set(s.account, a); }
    $('by-account').innerHTML = [...by].sort((a, b) => b[1].c - a[1].c).map(([a, t]) => `<div class="line"><span>${escapeHtml(a || 'Sin cuenta')} <span class="muted small">${t.n} venta(s)</span></span><b>${eur(t.c)}</b></div>`).join('') || '<p class="muted small">Sin ventas en este periodo.</p>';
    $('by-month').innerHTML = months.map(m => {
      const f = (x) => x.date.startsWith(m), v = sum(data.sales.filter(f)), g = sum(data.expenses.filter(f));
      return `<div class="line"><span>${showMonth(m)}<span class="d">Ventas ${eur(v)} · Gastos ${eur(g)}</span></span><b class="${v - g < 0 ? 'neg' : 'pos'}">${eur(v - g)}</b></div>`;
    }).join('') || '<p class="muted small">Aún no hay nada apuntado.</p>';
    $('accounts').innerHTML = [...new Set(data.sales.map(s => s.account).filter(Boolean))].map(a => `<option value="${escapeHtml(a)}">`).join('');
  }
  $('month').onchange = () => { month = $('month').value; render(); };

  // ---------- copia de seguridad ----------
  $('btn-backup').onclick = () => {
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const o = { name: `cuentas-${dayStr(new Date())}.json`, blob };
    const file = new File([blob], o.name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') error('No se pudo compartir: ' + e.message); });
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
  };
  $('btn-restore').onclick = () => $('restore-file').click();
  $('restore-file').onchange = async () => {
    const f = $('restore-file').files[0]; $('restore-file').value = '';
    if (!f) return;
    error('');
    let d = null; try { d = clean(JSON.parse(await f.text())); } catch {}
    if (!d) return error('Ese archivo no es una copia de seguridad de la app.');
    if (!confirm(`La copia tiene ${d.expenses.length} gasto(s) y ${d.sales.length} venta(s). Sustituirá lo que hay ahora (${data.expenses.length} y ${data.sales.length}). ¿Seguimos?`)) return;
    data = d; save(); render();
  };

  // ---------- inicio ----------
  ['lot-date', 'mat-date', 'sale-date'].forEach(id => { $(id).value = dayStr(new Date()); });
  $('sales-since').value = defaultSince('');
  render();
  window.Cuentas = { parseMoney, eur, addMailSales, render, tab, get data() { return data; } };
})();
