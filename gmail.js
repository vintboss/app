// Acceso de solo lectura a Gmail desde el navegador (sin servidor).
// Expone window.Gmail = { signIn, signOut, profile, findLabels, findCancellations }.
(function () {
  const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  let token = null, tokenExp = 0, client = null;

  function signIn() {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) return reject(new Error('No se ha podido cargar el inicio de sesión de Google.'));
      client = google.accounts.oauth2.initTokenClient({
        client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID,
        scope: SCOPE,
        callback: (r) => {
          if (r.error) return reject(new Error(r.error_description || r.error));
          token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000;
          resolve();
        },
        error_callback: (e) => reject(new Error(e.message || e.type || 'Inicio de sesión cancelado')),
      });
      client.requestAccessToken({ prompt: '' });
    });
  }

  function signOut() {
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
    token = null; tokenExp = 0;
  }

  async function api(path, params) {
    if (!token || Date.now() > tokenExp) await signIn();
    const url = new URL(API + path);
    if (params) for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
      if (r.ok) return r.json();
      if (r.status === 401 && attempt === 0) { await signIn(); continue; }
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 800 * (attempt + 1))); continue; }
      throw new Error('Gmail respondió ' + r.status);
    }
    throw new Error('Gmail no responde, prueba otra vez en un minuto.');
  }

  const profile = () => api('/profile');

  async function listIds(q) {
    const ids = [];
    let pageToken;
    do {
      const r = await api('/messages', { q, maxResults: 100, pageToken });
      (r.messages || []).forEach(m => ids.push(m.id));
      pageToken = r.nextPageToken;
    } while (pageToken && ids.length < 1000);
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
    const out = new Array(items.length); let i = 0, done = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) { const k = i++; out[k] = await fn(items[k]); onProgress && onProgress(++done, items.length); }
    }));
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

  window.Gmail = { signIn, signOut, profile, findLabels, findCancellations };
})();
