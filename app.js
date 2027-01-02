// Vintboss: lógica de pantalla.
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');

// ---------- almacenamiento local (puede fallar en modo privado) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const DEFAULTS = { exclude: ['lote'], doExclude: true, lots: true, rules: [{ name: 'Pantalones', words: ['pants'], on: true }] };
let settings = Object.assign({}, DEFAULTS, store.get('settings', {}));
if (!Array.isArray(settings.rules)) settings.rules = DEFAULTS.rules.map(r => ({ ...r }));
const saveSettings = () => store.set('settings', settings);

// ---------- estado ----------
const state = { email: '', since: 0, labels: [], cancels: [], outputs: [] };

// ---------- utilidades ----------
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (ms) => { const d = new Date(ms); return `${d.getDate()}/${d.getMonth() + 1} ${d.getHours()}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const toLocalInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// "Hoy o mañana" según el calendario, no por horas.
const endOfTomorrow = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 2).getTime(); };
const expiresSoon = (l) => !!l.deadline && l.deadline < endOfTomorrow();
const escapeHtml = (s) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wordRe = (w) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu');

function show(id, on = true) { $(id).hidden = !on; }
// ---------- aspecto claro u oscuro ----------
// Mientras no se toque el botón, sigue el del móvil.
const sysDark = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (document.documentElement.dataset.theme || (sysDark.matches ? 'dark' : 'light')) === 'dark';
function paintTheme() {
  const d = isDark();
  $('btn-theme').classList.toggle('is-dark', d);
  $('btn-theme').setAttribute('aria-label', d ? 'Cambiar a aspecto claro' : 'Cambiar a aspecto oscuro');
  document.querySelector('meta[name=theme-color]').content = d ? '#0b0f14' : '#0f766e';
}
$('btn-theme').onclick = () => { const t = isDark() ? 'light' : 'dark'; document.documentElement.dataset.theme = t; store.set('aspecto', t); paintTheme(); };
sysDark.addEventListener('change', paintTheme);
paintTheme();

document.addEventListener('gmail-espera', (e) => show('wait-note', e.detail));
function error(msg) { $('error').textContent = msg || ''; show('error', !!msg); if (msg) $('error').scrollIntoView({ block: 'center' }); }
function progress(text, frac) {
  show('progress', text != null);
  if (text != null) { $('progress-text').textContent = text; $('progress-bar').style.width = Math.round((frac || 0) * 100) + '%'; }
}

function parseSubject(subject) {
  const title = subject.replace(/^Etiqueta de envío para\s*/, '').split(/\.\s*Utilizar antes del/)[0].trim();
  const m = subject.match(/Utilizar antes del (\d{1,2})\/(\d{1,2})\/(\d{4}),?\s*(\d{1,2}):(\d{2})/);
  const deadline = m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).getTime() : null;
  return { title, deadline };
}

const activeRules = () => settings.rules.filter(r => r.on && r.name.trim() && r.words.some(w => w.trim()));
const restName = () => (settings.lots || activeRules().length ? 'Resto' : 'Todas');

// Orden de los PDF: Lotes, tus PDF (en el orden de la lista), Resto/Todas.
function groupOrder() {
  const names = [];
  if (settings.lots) names.push('Lotes');
  for (const r of activeRules()) if (!names.includes(r.name.trim())) names.push(r.name.trim());
  names.push(restName());
  return names;
}

function classify(title) {
  if (settings.doExclude) for (const w of settings.exclude) if (w.trim() && wordRe(w.trim()).test(title)) return { group: 'fuera', reason: `contiene "${w.trim()}"` };
  if (settings.lots && /,\s/.test(title)) return { group: 'Lotes' };
  for (const r of activeRules()) if (r.words.some(w => w.trim() && wordRe(w.trim()).test(title))) return { group: r.name.trim() };
  return { group: restName() };
}

function reclassify() {
  const valid = new Set([...groupOrder(), 'fuera']);
  for (const l of state.labels) {
    if (l.manual && valid.has(l.manual)) { l.group = l.manual; l.reason = 'a mano'; if (l.manual === 'fuera') l.include = false; continue; }
    l.manual = null;
    const wasOut = l.group === 'fuera';
    const c = classify(l.title); l.group = c.group; l.reason = c.reason;
    if (c.group === 'fuera') l.include = false;
    else if (wasOut) l.include = !l.err;
  }
}

function optionsChanged() { saveSettings(); reclassify(); renderReview(false); }

function renderOptions() {
  $('opt-lots').checked = settings.lots;
  $('opt-exclude').checked = settings.doExclude;
  $('opt-exclude-words').value = settings.exclude.join(', ');
  const box = $('rules'); box.innerHTML = '';
  settings.rules.forEach((r, i) => {
    const row = document.createElement('div'); row.className = 'rule';
    row.innerHTML = `<input type="checkbox" aria-label="Activar"${r.on ? ' checked' : ''}>
      <div class="rule-fields">
        <input type="text" class="rule-name" placeholder="Nombre del PDF" value="${escapeHtml(r.name)}">
        <input type="text" class="rule-words" placeholder="si el título dice… (adidas, nike)" value="${escapeHtml(r.words.join(', '))}">
      </div>
      <div class="rule-btns">
        <button type="button" class="mini" aria-label="Subir"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="mini del" aria-label="Borrar">✕</button>
      </div>`;
    const [cb, name, words] = row.querySelectorAll('input');
    const [up, del] = row.querySelectorAll('button');
    cb.onchange = () => { r.on = cb.checked; optionsChanged(); };
    name.onchange = () => { r.name = name.value.trim(); optionsChanged(); };
    words.onchange = () => { r.words = words.value.split(',').map(s => s.trim()).filter(Boolean); if (r.words.length && !r.name) { r.name = r.words[0][0].toUpperCase() + r.words[0].slice(1); name.value = r.name; } optionsChanged(); };
    up.onclick = () => { settings.rules.splice(i - 1, 0, settings.rules.splice(i, 1)[0]); renderOptions(); optionsChanged(); };
    del.onclick = () => { settings.rules.splice(i, 1); renderOptions(); optionsChanged(); };
    box.append(row);
  });
  syncHint();
}
function syncHint() {
  $('opt-hint').textContent = 'Se crearán, por cuenta: ' + groupOrder().join(' / ') +
    '. Si una etiqueta encaja en varios, va al primero de la lista.';
}
$('opt-lots').onchange = () => { settings.lots = $('opt-lots').checked; optionsChanged(); };
$('opt-exclude').onchange = () => { settings.doExclude = $('opt-exclude').checked; optionsChanged(); };
$('opt-exclude-words').onchange = () => { settings.exclude = $('opt-exclude-words').value.split(',').map(s => s.trim()).filter(Boolean); optionsChanged(); };
$('btn-add-rule').onclick = () => {
  settings.rules.push({ name: '', words: [], on: true });
  renderOptions();
  $('rules').lastElementChild.querySelector('.rule-words').focus();
};

// ---------- sesión ----------
const WAIT = 'Espera a que termine de leer esta cuenta y vuelve a probar.';
const working = () => Gmail.busy || !$('progress').hidden;
function resetSteps() {
  ['step-review', 'step-result'].forEach(id => show(id, false));
  state.labels = []; state.cancels = [];
}
// opts.email: entrar con esa cuenta. opts.add: elegir otra distinta.
async function login(opts = {}) {
  error('');
  if (working()) return error(WAIT);
  try {
    const email = DEMO ? opts.email || (opts.add ? 'otra@ejemplo.com' : 'demo@ejemplo.com')
      : opts.email && Gmail.use(opts.email) ? opts.email : await Gmail.connect(opts);
    if (email !== state.email) resetSteps();
    state.email = email;
    $('who-email').textContent = state.email;
    show('btn-login', false); show('who', true); show('step-search', true);
    const last = store.get('last:' + state.email, null);
    const since = last || Date.now() - 7 * 864e5;
    $('since').value = toLocalInput(since);
    // El campo solo guarda minutos: se recuerda el instante exacto para no repetir la última etiqueta.
    state.prefill = { text: $('since').value, ms: since };
    $('since-hint').textContent = last
      ? 'Empieza justo después de la última etiqueta que marcaste como hecha.'
      : 'Primera vez: por defecto busca los últimos 7 días. Cámbialo si quieres.';
    document.dispatchEvent(new Event('sesion'));
  } catch (e) { error('No se ha podido iniciar sesión: ' + e.message); }
}
function logout() {
  if (working()) return error(WAIT);
  if (!DEMO) Gmail.signOut();
  state.email = ''; ['who', 'step-search', 'step-review', 'step-result'].forEach(id => show(id, false)); show('btn-login', true);
  resetSteps();
  document.dispatchEvent(new Event('salida'));
}

// ---------- buscar ----------
async function demoLabels() {
  const base = '../trabajo/muestras/';
  const names = (await (await fetch(base + 'index.txt')).text()).split('\n').filter(Boolean);
  const titles = ['Levi’s Baggy Jeans Parachute Pants', 'Adidas Track Bomber Jacket', 'Lote prueba', 'Nike Track Pants, Lacoste Sweater', 'Ralph Lauren Sweater'];
  const t0 = Date.now() - 5 * 864e5;
  const out = [];
  for (let i = 0; i < names.length; i++) {
    const bytes = new Uint8Array(await (await fetch(base + names[i])).arrayBuffer());
    const dl = new Date(t0 + (i + 7) * 36e5 * 10);
    out.push({ id: 'd' + i, date: t0 + i * 36e5 * 9, account: i % 3 ? 'cuentaA' : 'cuentaB',
      subject: `Etiqueta de envío para ${titles[i % titles.length]}. Utilizar antes del ${dl.getDate()}/${dl.getMonth() + 1}/${dl.getFullYear()}, 10:00`,
      pdfs: [{ name: names[i], bytes }] });
  }
  return out.reverse();
}

async function search() {
  error(''); show('step-review', false); show('step-result', false);
  const typed = $('since').value;
  const since = state.prefill && state.prefill.text === typed ? state.prefill.ms : new Date(typed).getTime();
  if (!since) return error('Elige una fecha válida.');
  state.since = since;
  $('btn-search').disabled = true;
  try {
    progress('Buscando correos de etiquetas…', 0.02);
    const raw = DEMO ? await demoLabels()
      : await Gmail.findLabels(since, (d, n) => progress(`Descargando etiquetas… ${d} de ${n}`, d / n * 0.6));
    state.cancels = DEMO ? [] : await Gmail.findCancellations(since).catch(() => []);
    const labels = [];
    let k = 0;
    for (const m of raw) {
      const { title, deadline } = parseSubject(m.subject);
      const c = classify(title);
      // Un correo de etiqueta sin PDF reconocible nunca se pierde en silencio: sale en la lista con aviso.
      if (!m.pdfs.length) labels.push({ key: m.id + ':sin-pdf', date: m.date, title, deadline, account: m.account || state.email.split('@')[0],
        group: c.group, reason: c.reason, include: false, err: 'sin PDF adjunto', bytes: null, layout: null });
      for (const pdf of m.pdfs) {
        progress(`Analizando etiquetas… ${++k}`, 0.6 + 0.4 * k / Math.max(1, raw.length));
        let layout = null, err = null;
        try {
          const doc = await pdfjsLib.getDocument({ data: pdf.bytes.slice() }).promise;
          layout = await LabelCrop.analyze(doc, pdfjsLib);
          doc.destroy();
        } catch (e) { err = e.message; }
        labels.push({ key: m.id + ':' + pdf.name, date: m.date, title, deadline, account: m.account || state.email.split('@')[0],
          group: c.group, reason: c.reason, include: c.group !== 'fuera' && !err, err, bytes: pdf.bytes, layout });
      }
    }
    labels.sort((a, b) => a.date - b.date || a.key.localeCompare(b.key));
    state.labels = labels;
    Acceso.learn(state.email, labels.map(l => l.account));
    progress(null);
    renderReview();
  } catch (e) { progress(null); error('Error al buscar: ' + e.message); }
  finally { $('btn-search').disabled = false; }
}

// ---------- revisar ----------
function renderReview(scroll = true) {
  const L = state.labels;
  show('step-review', true); show('step-result', false);
  renderOptions();
  if (!L.length) {
    $('summary').textContent = 'No hay etiquetas nuevas desde esa fecha.';
    $('warnings').innerHTML = ''; $('lists').innerHTML = ''; $('btn-build').disabled = true; return;
  }
  const accounts = [...new Set(L.map(l => l.account))];
  const out = L.filter(l => l.group === 'fuera').length;
  $('summary').textContent = `${L.length} etiquetas en ${accounts.length} cuenta(s)` + (out ? `; se quitan ${out}.` : '.') + ' Ordenadas de la más antigua a la más nueva.';

  const w = [];
  const soon = L.filter(l => l.include && expiresSoon(l));
  if (soon.length) w.push(`<div class="warn"><b>${soon.length} caducan hoy o mañana.</b> Van marcadas con ⏰.</div>`);
  if (state.cancels.length) w.push(`<div class="warn"><b>${state.cancels.length} petición(es) de cancelación.</b> Solo es un aviso: no se quita ninguna etiqueta.<ul>` +
    state.cancels.map(c => `<li>${fmtDate(c.date)} — ${escapeHtml(c.article || '¿?')}${c.reason ? ` <i>(${escapeHtml(c.reason)})</i>` : ''}</li>`).join('') + '</ul></div>');
  const bad = L.filter(l => l.err && l.group !== 'fuera');
  if (bad.length) w.push(`<div class="warn"><b>${bad.length} etiqueta(s) no se han podido leer</b> y NO estarán en los PDF. Descárgalas desde Vinted:<ul>` +
    bad.map(l => `<li>${fmtDate(l.date)} — ${escapeHtml(l.title)}</li>`).join('') + '</ul></div>');
  $('warnings').innerHTML = w.join('');

  let html = '';
  for (const acc of accounts) {
    html += `<h3 class="account">Cuenta: ${escapeHtml(acc)}</h3>`;
    for (const g of [...groupOrder(), 'fuera']) {
      const items = L.filter(l => l.account === acc && l.group === g);
      if (!items.length) continue;
      html += `<div class="group"><h3><span>${g === 'fuera' ? 'Se quitan' : escapeHtml(g)}</span><span class="muted small">${items.length}</span></h3>`;
      items.forEach((l, i) => {
        const soonTag = expiresSoon(l) ? '<span class="tag soon">⏰</span>' : '';
        const opts = [...groupOrder(), 'fuera'].map(o => `<option value="${escapeHtml(o)}"${o === l.group ? ' selected' : ''}>${o === 'fuera' ? 'Quitar' : 'PDF ' + escapeHtml(o)}</option>`).join('');
        html += `<div class="item${l.include ? '' : ' off'}"><input type="checkbox" data-key="${escapeHtml(l.key)}"${l.include ? ' checked' : ''}${l.err ? ' disabled' : ''} aria-label="Incluir">` +
          `<span class="n">${i + 1}.</span><span class="t">${escapeHtml(l.title)}${soonTag}${l.reason ? `<span class="tag">${escapeHtml(l.reason)}</span>` : ''}` +
          `<span class="d">${fmtDate(l.date)}</span>` +
          `<select class="move" data-key="${escapeHtml(l.key)}" aria-label="Mover a">${opts}</select></span></div>`;
      });
      html += '</div>';
    }
  }
  $('lists').innerHTML = html;
  $('btn-build').disabled = false;
  $('lists').querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', () => {
    const l = state.labels.find(x => x.key === cb.dataset.key); l.include = cb.checked;
    cb.closest('.item').classList.toggle('off', !cb.checked);
  }));
  $('lists').querySelectorAll('select.move').forEach(sel => sel.addEventListener('change', () => {
    const l = state.labels.find(x => x.key === sel.dataset.key);
    l.manual = sel.value;
    if (sel.value !== 'fuera' && l.group === 'fuera') l.include = !l.err;
    reclassify(); renderReview(false);
  }));
  if (scroll) $('step-review').scrollIntoView({ behavior: 'smooth' });
}

// ---------- crear PDF ----------
async function build() {
  error(''); $('btn-build').disabled = true;
  try {
    const d = new Date(); const stamp = `${pad(d.getDate())}-${pad(d.getMonth() + 1)}`;
    const sel = state.labels.filter(l => l.include && l.layout);
    const groups = new Map();
    for (const l of sel) {
      const k = l.account + '|' + (l.group === 'fuera' ? restName() : l.group);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(l);
    }
    state.outputs.forEach(o => URL.revokeObjectURL(o.url));
    state.outputs = [];
    let i = 0;
    for (const acc of [...new Set(sel.map(l => l.account))]) for (const g of groupOrder()) {
      const items = groups.get(acc + '|' + g); if (!items) continue;
      progress(`Creando PDF ${++i}…`, i / groups.size);
      items.sort((a, b) => a.date - b.date || a.key.localeCompare(b.key));
      const bytes = await LabelCrop.buildPdf(items.map(l => ({ bytes: l.bytes, layout: l.layout })), PDFLib);
      const name = `${acc}-${g}-${stamp}.pdf`.replace(/[\\/:*?"<>|]/g, '_');
      const blob = new Blob([bytes], { type: 'application/pdf' });
      state.outputs.push({ name, count: items.length, blob, url: URL.createObjectURL(blob) });
    }
    progress(null);
    renderOutputs();
  } catch (e) { progress(null); error('Error al crear el PDF: ' + e.message); }
  finally { $('btn-build').disabled = false; }
}

function renderOutputs() {
  show('step-result', true); show('saved-msg', false);
  const box = $('outputs'); box.innerHTML = '';
  for (const o of state.outputs) {
    const row = document.createElement('div'); row.className = 'out';
    row.innerHTML = `<span class="name">${escapeHtml(o.name)} · ${o.count} etiqueta(s)</span>`;
    const pr = document.createElement('button'); pr.className = 'print'; pr.textContent = 'Imprimir';
    pr.onclick = () => share(o);
    const vw = document.createElement('button'); vw.textContent = 'Ver';
    vw.onclick = () => window.open(o.url, '_blank');
    const dl = document.createElement('button'); dl.textContent = 'Guardar';
    dl.onclick = () => { const a = document.createElement('a'); a.href = o.url; a.download = o.name; a.click(); };
    row.append(pr, vw, dl); box.append(row);
  }
  $('step-result').scrollIntoView({ behavior: 'smooth' });
}

async function share(o) {
  const file = new File([o.blob], o.name, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: o.name }); } catch (e) { if (e.name !== 'AbortError') error('No se pudo compartir: ' + e.message); }
  } else window.open(o.url, '_blank');
}

function saveLast() {
  const used = state.labels.filter(l => l.include);
  if (!used.length) return;
  const last = Math.max(...state.labels.map(l => l.date));
  store.set('last:' + state.email, last + 1);
  const l = state.labels.find(x => x.date === last);
  $('saved-msg').textContent = `Hecho. La próxima vez empezará después de: ${l.title.slice(0, 60)} (${fmtDate(last)}).`;
  show('saved-msg', true);
}

$('btn-login').onclick = () => login();
$('btn-logout').onclick = logout;
$('btn-search').onclick = search;
$('btn-build').onclick = build;
$('btn-save-last').onclick = saveLast;
if (DEMO) document.title += ' (demo)';
