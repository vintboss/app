// Acceso de solo lectura a Gmail desde el navegador (sin servidor).
// Expone window.Gmail = { connect, use, signOut, busy, findLabels, findCancellations, findSales, findPickups }.
(function () {
  const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  // Un permiso por cuenta, solo en memoria: volver a una cuenta ya abierta no pide entrar otra vez.
  const tokens = new Map();
  let current = '', renewing = null, running = 0;

  // Abre la ventana de Google. Hay que llamarla directamente desde un toque, o el móvil la bloquea.
  function ask({ email, add } = {}) {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) return reject(new Error('No se ha podido cargar el inicio de sesión de Google.'));
      const opts = { client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID, scope: SCOPE,
        callback: (r) => {
          if (r.error) return reject(new Error(r.error_description || r.error));
          resolve({ token: r.access_token, exp: Date.now() + (r.expires_in - 60) * 1000, noScope: !!r.scope && !r.scope.split(' ').includes(SCOPE) });
        },
        error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'has cerrado la ventana de Google' : e.message || e.type || 'Inicio de sesión cancelado')),
      };
      if (email) opts.login_hint = email;
      google.accounts.oauth2.initTokenClient(opts).requestAccessToken({ prompt: add ? 'select_account consent' : '' });
    });
  }

  // ---------- ritmo ----------
  // Google deja gastar 6.000 puntos por minuto y cuenta; si se pasa, responde 403 y los fallos también gastan.
  const BUDGET = 5400, MIN = 60000, sleep = (ms) => new Promise(s => setTimeout(s, ms));
  let spent = [], waiting = 0;
  const paused = new Map(); // por cuenta: el límite de una no frena a otra
  async function wait(ms, note) {
    if (note && !waiting++) document.dispatchEvent(new CustomEvent('gmail-espera', { detail: true }));
    await sleep(ms);
    if (note && !--waiting) document.dispatchEvent(new CustomEvent('gmail-espera', { detail: false }));
  }
  async function turn(cost, who) {
    for (;;) {
      const now = Date.now();
      spent = spent.filter(x => now - x.t < MIN);
      const until0 = paused.get(who) || 0, mine = spent.filter(x => x.who === who);
      if (now < until0) { await wait(until0 - now + 50, true); continue; }
      let over = mine.reduce((a, x) => a + x.c, 0) + cost - BUDGET, until = 0;
      for (const x of mine) { if (over <= 0) break; over -= x.c; until = x.t + MIN; }
      if (!until) break;
      await wait(until - now + 50, true);
    }
    spent.push({ t: Date.now(), c: cost, who });
  }

  // Una petición a Gmail, al ritmo permitido y reintentando lo que es pasajero.
  async function request(url, token, cost, onExpired) {
    for (let fails = 0, limits = 0, expired = false; ;) {
      const who = token();
      await turn(cost, who);
      const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token() } });
      if (r.ok) return r.json();
      if (r.status === 401 && onExpired && !expired) { expired = true; await onExpired(); continue; }
      const e = (await r.json().catch(() => ({}))).error || {}, reason = e.errors?.[0]?.reason || e.status || '';
      // Demasiadas peticiones: paran todas a la vez hasta que Google vuelva a dejar.
      if ((r.status === 429 || /rateLimit|RESOURCE_EXHAUSTED/i.test(reason)) && limits++ < 6) { paused.set(who, Date.now() + 20000); continue; }
      if ((r.status === 403 || r.status >= 500) && fails < 3) { await sleep(1000 * 2 ** fails++); continue; }
      const why = [reason, e.message].filter(Boolean).join(': ').slice(0, 300);
      throw new Error(`Gmail respondió ${r.status}${why ? ' (' + why + ')' : ''}`);
    }
  }

  // Entra con una cuenta y devuelve su correo. Si falla, la cuenta que había sigue puesta.
  async function connect(opts) {
    const t = await ask(opts);
    if (t.noScope) throw new Error('Google no ha dado permiso para leer el correo. Prueba otra vez desde «Añadir otra cuenta» y toca Continuar en todas las pantallas');
    const email = (await request(API + '/profile', () => t.token, 1)).emailAddress;
    // Con una lectura en marcha solo vale la misma cuenta.
    if (running && current && email !== current) throw new Error('has entrado con otra cuenta mientras se leía ' + current + '. Prueba otra vez');
    tokens.set(email, t); current = email;
    return email;
  }

  // Pasa a una cuenta ya abierta. false si hay que volver a entrar.
  function use(email) {
    const t = tokens.get(email);
    if (!t || Date.now() > t.exp) return false;
    current = email; return true;
  }

  // Cierra solo la cuenta actual.
  function signOut() {
    const t = tokens.get(current);
    if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t.token, () => {});
    tokens.delete(current); current = '';
  }

  // Permiso caducado a medias: se renueva y se comprueba que sigue siendo la misma cuenta.
  function renew() {
    renewing = renewing || connect({ email: current }).finally(() => { renewing = null; });
    return renewing;
  }

  async function api(path, params) {
    const live = () => { const t = tokens.get(current); return t && Date.now() < t.exp ? t.token : null; };
    if (!live()) await renew();
    const url = new URL(API + path);
    if (params) for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    return request(url, live, path === '/messages' ? 5 : path.includes('/attachments/') ? 20 : params?.format === 'full' ? 60 : 20, renew);
  }

  // Mientras se lee una cuenta no se puede cambiar a otra: nunca se mezclan sus correos.
  const guard = (fn) => async (...a) => { running++; try { return await fn(...a); } finally { running--; } };

  async function listIds(q) {
    const ids = [];
    let pageToken;
    do {
      const r = await api('/messages', { q, maxResults: 100, pageToken });
      (r.messages || []).forEach(m => ids.push(m.id));
      pageToken = r.nextPageToken;
    } while (pageToken && ids.length < 5000);
    return ids;
  }

  function b64urlToBytes(s) {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }
  const b64urlToText = s => new TextDecoder('utf-8').decode(b64urlToBytes(s));

  function walk(part, fn) { fn(part); (part.parts || []).forEach(p => walk(p, fn)); }
  const header = (msg, name) => (msg.payload.headers || []).find(h => h.name.toLowerCase() === name)?.value || '';

  function bodyText(msg) {
    let plain = '', html = '';
    walk(msg.payload, p => {
      if (!p.body?.data) return;
      if (p.mimeType === 'text/plain') plain += b64urlToText(p.body.data);
      else if (p.mimeType === 'text/html') html += b64urlToText(p.body.data);
    });
    if (plain) return plain;
    const d = new DOMParser().parseFromString(html, 'text/html');
    return d.body ? d.body.textContent : '';
  }

  async function pool(items, n, fn, onProgress) {
    const out = new Array(items.length); let i = 0, done = 0, failed = null;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length && !failed) {
        const k = i++;
        try { out[k] = await fn(items[k]); onProgress && onProgress(++done, items.length); } catch (e) { failed = failed || e; }
      }
    }));
    // Se falla cuando ya han parado todas: no queda ninguna lectura suelta.
    if (failed) throw failed;
    return out;
  }

  const afterQ = since => 'after:' + Math.floor(since / 1000);

  // Devuelve [{id, date(ms), subject, account, pdfs:[{name, bytes}]}] de los correos de etiquetas desde `since`.
  async function findLabels(since, onProgress) {
    const ids = await listIds(`subject:"Etiqueta de envío para" has:attachment ${afterQ(since)}`);
    const msgs = await pool(ids, 4, async (id) => {
      const m = await api('/messages/' + id, { format: 'full' });
      const date = Number(m.internalDate);
      if (date < since) return null;
      const subject = header(m, 'subject').replace(/^\s*((fwd?|rv|re|reenviado|fw)\s*:\s*)+/i, '');
      if (!subject.startsWith('Etiqueta de envío para')) return null;
      const text = bodyText(m);
      const account = (text.match(/Hola,\s*([^\s:<]+)\s*:/) || [])[1] || '';
      const atts = [];
      walk(m.payload, p => { if (p.filename && /\.pdf$/i.test(p.filename) && /^Etiqueta/i.test(p.filename) && p.body?.attachmentId) atts.push(p); });
      const pdfs = [];
      for (const p of atts) {
        const a = await api(`/messages/${id}/attachments/${p.body.attachmentId}`);
        pdfs.push({ name: p.filename, bytes: b64urlToBytes(a.data) });
      }
      return { id, date, subject, account, pdfs };
    }, onProgress);
    return msgs.filter(Boolean);
  }

  // Peticiones de cancelación desde `since`: [{date, article, reason}]
  async function findCancellations(since) {
    const ids = await listIds(`subject:"quiere cancelar" ${afterQ(since)}`);
    const msgs = await pool(ids, 4, async (id) => {
      const m = await api('/messages/' + id, { format: 'full' });
      const t = bodyText(m);
      return {
        date: Number(m.internalDate),
        article: (t.match(/compra de\s*["“]([^"”]+)["”]/) || [])[1] || '',
        reason: (t.match(/debido a\s*["“]([^"”]*)["”]/) || [])[1] || '',
      };
    });
    return msgs.filter(c => c.date >= since);
  }

  // Lee un correo "Has vendido un artículo en Vinted" (llega cuando el cliente paga). null si no se entiende.
  function parseSale(t) {
    const r = t.replace(/[\s\u00a0]+/g, ' ').match(/Hola, ?([^\s:<]+) ?: (\S+) ha comprado(?: lo siguiente)? (.+?) (\d[\d.]*,\d{2}) ?€/);
    if (!r) return null;
    return { account: r[1].toLowerCase(), buyer: r[2], title: r[3].replace(/^\d+ (?=Lote de \d+ artículos)/, ''), cents: parseInt(r[4].replace(/[.,]/g, ''), 10) };
  }

  const plainText = (s) => new DOMParser().parseFromString(s || '', 'text/html').documentElement.textContent;

  // Ventas pagadas desde `since`, sin volver a abrir las ya guardadas: { sales:[{tx, cents, account, buyer, title, date}], bad:[{date}], had }
  // Si se corta a medias, el error lleva en `sales` lo que ya se había leído.
  async function findSales(since, onProgress, known = new Set()) {
    const all = await listIds(`subject:"Has vendido un artículo en Vinted" ${afterQ(since)}`);
    const ids = all.filter(id => !known.has('m:' + id)), sales = [], bad = [];
    let noSnippet = 0;
    const one = async (id) => {
      // El resumen del correo ya suele traer la venta entera y cuesta tres veces menos que abrirlo.
      let m = null, s = null;
      if (noSnippet < 3) { m = await api('/messages/' + id, { format: 'metadata' }); s = parseSale(plainText(m.snippet)); noSnippet = s ? 0 : noSnippet + 1; }
      if (!s) m = await api('/messages/' + id, { format: 'full' });
      const date = Number(m.internalDate);
      if (date < since || !/Has vendido un artículo/i.test(header(m, 'subject').normalize('NFC'))) return;
      if (!s) s = parseSale(bodyLines(m).join(' '));
      // Este correo no trae número de transacción: se identifica por el propio correo.
      if (s && s.cents > 0) sales.push({ ...s, tx: 'm:' + id, date }); else bad.push({ date });
    };
    try { await pool(ids, 4, one, onProgress); } catch (e) { e.sales = sales; throw e; }
    return { sales, bad, had: all.length - ids.length };
  }

  // Texto del correo línea a línea (cada etiqueta HTML separa), para leer los avisos de recogida.
  function bodyLines(msg, comments) {
    let html = '', plain = '';
    walk(msg.payload, p => {
      if (!p.body?.data) return;
      if (p.mimeType === 'text/html') html += b64urlToText(p.body.data);
      else if (p.mimeType === 'text/plain') plain += b64urlToText(p.body.data);
    });
    let t = plain;
    if (html) {
      t = html.replace(comments ? /<!--|-->/g : /<!--[\s\S]*?-->/g, '\n').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '\n');
      t = new DOMParser().parseFromString('<textarea>' + t.replace(/</g, '&lt;') + '</textarea>', 'text/html').querySelector('textarea').value;
    }
    // Tildes siempre en la misma forma, para que los textos buscados coincidan.
    return t.normalize('NFC').replace(/[\u00ad\u034f\u200b-\u200f\u2007\ufeff]/g, '').split('\n').map(s => s.replace(/[\s\u00a0]+/g, ' ').trim()).filter(Boolean);
  }

  const isoDay = (ms) => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const ymd = (y, m, d) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '');
  function spanishDay(s) { // "25/11/2026" o "25 de noviembre de 2026"
    let m = s.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\b/); if (m) return ymd(m[3], m[2], m[1]);
    m = s.match(/\b(\d{1,2}) de ([a-z]+) (?:de|del) (\d{4})\b/i); return m && MONTHS.includes(m[2].toLowerCase()) ? ymd(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]) : '';
  }
  const numberLast = (s) => s.replace(/^(\d{1,4}[A-Za-z]?),? (?!DE |de )(.+)$/, '$2, $1'); // SEUR escribe "6 GABRIEL CISCAR"
  const OTHERS = [['GLS', /\bgls\b/i], ['DHL', /\bdhl\b/i], ['Mondial Relay', /mondial ?relay/i], ['UPS', /\bups\b/i], ['Celeritas', /celeritas/i], ['CTT Express', /\bctt\b/i], ['Nacex', /nacex/i], ['MRW', /\bmrw\b/i], ['Tipsa', /tipsa/i], ['Paack', /paack/i], ['Chronopost', /chronopost/i], ['DPD', /\bdpd\b/i]];

  // SEUR, Correos y las demás. undefined si no es de ninguna; { skip } si es suyo pero no es un paquete por recoger.
  function parseOther(L, from) {
    const all = L.join(' '), end = (re) => L.findIndex(s => re.test(s));
    if (/SEUR/.test(all) && /pickup/i.test(from + all) && !/^.*correos/i.test(from)) {
      const num = (all.match(/env[ií]o\b.{0,12}?(?:n\s*[°º]\s*)?(\d{10,})/i) || [])[1];
      if (!num) return null;
      if (/ha sido recogido por el destinatario/i.test(all)) return { carrier: 'SEUR', num, got: true };
      if (/devuelto al remitente|ha sido devuelto/i.test(all)) return { carrier: 'SEUR', num, back: true };
      if (!/disponible para su recogida/i.test(all)) return { skip: true };
      const a = end(/^A:$/), h = end(/^Horario de apertura$/), dir = a >= 0 ? L.slice(a + 1, h > a ? h : a + 4) : [];
      if (dir.length < 2) return null;
      const e = end(/^Síguenos/), lk = L.findIndex(s => /este código en el teclado/i.test(s));
      return {
        carrier: 'SEUR', num, back: false, code: lk >= 0 ? (L.slice(lk, lk + 3).join(' ').match(/\b(\d{4,10})\b/) || [])[1] || '' : '', how: 'Enseña el QR del correo',
        shop: dir[0], addr: dir.slice(1).map(numberLast).join(', '), due: spanishDay((all.match(/hasta el próximo(.{5,50})/i) || [])[1] || ''),
        item: '', hours: h >= 0 && e > h ? L.slice(h + 1, e).join(' ').replace(/ (?=(sábado|domingo|martes|miércoles|jueves|viernes)\b)(?<!-\s)/gi, ' · ') : '', lost: false,
      };
    }
    if (/Citypaq|en la oficina de Correos|Gracias por confiar en Correos/i.test(all)) {
      const num = (all.match(/\b([A-Z]{2}[A-Z0-9]{9,}[A-Z])\b/) || [])[1];
      if (!num) return /recoger|te espera/i.test(all.slice(0, 600)) ? null : { skip: true };
      if (/paquete ha sido devuelto|ha sido devuelto al remitente/i.test(all)) return { carrier: 'Correos', num, back: true };
      if (/hemos entregado tu envío/i.test(all)) return { carrier: 'Correos', num, got: true };
      const pin = end(/^PIN Apertura/i);
      if (/listo para recoger en la taquilla/i.test(all)) {
        const code = pin >= 0 ? (L.slice(pin, pin + 2).join(' ').match(/\b(\d{4,10})\b/) || [])[1] || '' : '', h = end(/^HORARIO:?$/i), e = end(/^Para más información/i);
        const dir = pin >= 0 && h > pin ? L.slice(pin + 2, h) : [], street = dir.findIndex(s => /^\d{5} /.test(s));
        if (dir.length < 2) return null;
        return { carrier: 'Correos', num, back: false, code, shop: 'Taquilla ' + dir[0].replace(/ - [A-Z0-9]{6,}$/, ''), addr: dir.slice(1, street > 0 ? street + 1 : 3).join(', '),
          due: spanishDay((all.match(/hasta el(.{5,40})/i) || [])[1] || ''), item: '', hours: h >= 0 && e > h ? L.slice(h + 1, e).join(' · ') : '', lost: false };
      }
      const office = all.match(/te espera en la oficina de Correos (.+?) situada en (.+?)\. Si no/i);
      if (office) {
        const who = (all.match(/procedente de (.+?) te espera/i) || [])[1];
        return { carrier: 'Correos', num, back: false, code: '', fresh: true, how: 'DNI y n.º de envío', shop: 'Oficina de Correos ' + office[1], addr: office[2].replace(/(\d)([A-ZÁÉÍÓÚÑ]{2,})/g, '$1, $2'), due: '', item: who ? 'Lo envía ' + who : '', hours: '', lost: false };
      }
      if (/trasladado a una oficina/i.test(all)) {
        const i = end(/oficina de Correos:$/i), dir = i >= 0 ? L.slice(i + 1, i + 3) : [];
        return dir.length ? { carrier: 'Correos', num, back: false, code: '', fresh: true, how: 'Espera el aviso de la oficina', shop: 'Oficina de Correos', addr: dir.join(', '), due: '', item: '', hours: '', lost: false } : null;
      }
      return { skip: true };
    }
    // Sin correos reales de estas: solo se apunta lo que el aviso dice claro. Lo demás, en el correo.
    const hit = OTHERS.find(([, re]) => re.test(from)); if (!hit) return undefined;
    const ready = /(?:list[oa]|disponible|te espera|esperando|esperándote)\b.{0,90}?(?:recog|retir|punto|tienda|parcel ?shop|oficina|locker|taquilla)|(?:puedes|pasa(?:r)? a|ya puede[s]?) (?:recoger|retirar)/i;
    const num = (all.match(/(?:env[ií]o|paquete|seguimiento|expedici[oó]n|referencia|localizador|tracking)\b[^0-9A-Z]{0,25}([A-Z]{0,4}\d[A-Z0-9]{7,})\b/) || all.match(/\b(\d{10,})\b/) || [])[1];
    if (num && /devuelto al remitente|devuelto a origen/i.test(all) && !/si no .{0,60}devuel/i.test(all)) return { carrier: hit[0], num, back: true };
    if (!ready.test(all.slice(0, 3000))) return { skip: true };
    return { carrier: hit[0], num: num || '', back: false, code: (all.match(/(?:c[oó]digo|PIN)(?: de (?:recogida|apertura|entrega))?\s*(?:es)?\s*:?\s*(\d{4,8})\b/i) || [])[1] || '', how: 'Código en el correo',
      shop: hit[0] + ': dirección en el correo', addr: '', due: spanishDay((all.match(/(?:hasta el|antes del)(.{5,45})/i) || [])[1] || ''), item: '', hours: '', lost: false };
  }

  // Lee un aviso de recogida. null si no se entiende.
  // { carrier, num, back } si lo han devuelto; si no, { carrier, num, code, shop, addr, due, item, hours, lost }.
  function parsePickup(L, date, hidden = L, from = '') {
    const all = L.join(' '), other = /vinted|inpost/i.test(from.replace(/^.*</, '')) ? undefined : parseOther(L, from);
    if (other !== undefined) return other;
    const after = (re) => { const i = L.findIndex(s => re.test(s)); return i < 0 ? [] : L.slice(i + 1); };
    const until = (arr, re) => { const i = arr.findIndex(s => re.test(s)); return i < 0 ? [] : arr.slice(0, i); };

    if (/N\.º de seguimiento/.test(all) && /Vinted Go/.test(all)) {
      const num = (all.match(/N\.º de seguimiento:?\s*([A-Z0-9]{8,})/) || [])[1];
      const dir = until(after(/^Dirección$/), /^Detalles del pedido$/).filter(s => !/ de Vinted Go$/i.test(s));
      const due = all.match(/Recoger antes del\s*(\d{2})\/(\d{2})\/(\d{4})/);
      if (!num || dir.length < 2) return null;
      const hours = until(after(/^Horario de apertura$/), /^(Código de recogida|N\.º de seguimiento:?|¿Necesitas ayuda\?)$/);
      return {
        carrier: 'Vinted Go', num, back: false,
        code: (all.match(/Código de recogida\b.{0,90}?\b(\d{4,8})\b/) || [])[1] || '',
        shop: dir[0], addr: dir.slice(1).join(', '),
        due: due ? `${due[3]}-${due[2]}-${due[1]}` : '',
        item: after(/^Detalles del pedido$/)[0] || '',
        hours: hours.join(' ').replace(/ (?=(Lunes|Martes|Miércoles|Jueves|Viernes|Sábado|Domingo))/g, ' · '),
        lost: /ya no podrás reclamar/.test(all),
      };
    }
    if (/InPost/i.test(all)) {
      const num = (all.match(/(?:paquete|pedido)\s*(?:n\.\s*[°º]\s*)?(\d{6,})/i) || [])[1];
      if (!num) return null;
      if (/devuelto a origen/i.test(all)) return { carrier: 'InPost', num, back: true };
      const dir = until(after(/esperando en:$/i), /^(Información|INFORMACIÓN)/);
      if (dir.length < 2) return null;
      // Los días que quedan solo vienen en una parte oculta del correo, y son aproximados.
      const last = /Hoy es el último día/i.test(all), n = last ? '0' : (hidden.join(' ').match(/(?:Te quedan|Dispones de)\s*(\d{1,2})\s*días?/i) || [])[1];
      let due = '';
      if (n != null) { const d = new Date(date); due = isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + +n).getTime()); }
      return {
        carrier: 'InPost', num, back: false, code: (all.match(/código:\s*(\d{4,8})\b/i) || all.match(/Código de recogida:?\s*(\d{4,8})\b/i) || [])[1] || '',
        shop: dir[0], addr: dir.slice(1).join(', '), due, approx: !!due && !last, item: '', hours: '', lost: false,
      };
    }
    return null;
  }

  // Avisos de recogida desde `since`: { picks:[{...parsePickup, date}], bad:[{date, subject}] }
  async function findPickups(since, onProgress) {
    const q = ['recoger tu paquete', 'recoge tu paquete', 'paquete te está esperando', 'paquete se ha devuelto'].map(s => `subject:"${s}"`).join(' ');
    const more = 'subject:"punto Pickup" subject:"envío ha sido recogido" subject:Citypaq subject:"sobre su envío"';
    const rest = 'from:(gls OR dhl OR dpd OR mondialrelay OR ups OR celeritas OR ctt OR nacex OR mrw OR tipsa OR paack OR chronopost) {recoger recogida retirar parcelshop}';
    const ids = [...new Set([...await listIds(`{${q} ${more}} ${afterQ(since)}`), ...await listIds(`${rest} ${afterQ(since)}`)])];
    const picks = [], bad = [];
    await pool(ids, 4, async (id) => {
      const m = await api('/messages/' + id, { format: 'full' });
      const date = Number(m.internalDate);
      if (date < since) return;
      const p = parsePickup(bodyLines(m), date, bodyLines(m, true), header(m, 'from') || '');
      if (p?.skip) return;
      if (p && !p.num && !p.back) p.num = 'aviso ' + isoDay(date);
      if (p) picks.push({ ...p, date }); else bad.push({ date, subject: header(m, 'subject') });
    }, onProgress);
    return { picks, bad };
  }

  window.Gmail = {
    connect, use, signOut, parseSale, parsePickup, bodyLines, get busy() { return running > 0; },
    findLabels: guard(findLabels), findCancellations: guard(findCancellations), findSales: guard(findSales), findPickups: guard(findPickups),
  };
})();
