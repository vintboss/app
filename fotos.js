// Fotos: pone un fondo nuevo a prendas ya recortadas por el iPhone (PNG sin fondo que guarda el atajo).
// Todo en el móvil. La prenda no se redibuja: solo se coloca encima del fondo, con una sombra.
(function () {
  const SIDE = 2000, BATCH = 20, MAX = 250;
  const BGS = [{ id: '1', name: 'Claro liso' }, { id: '3', name: 'Grano fino' }, { id: '6', name: 'Jaspeado' }];
  let items = [], bg = store.get('fondo', '6'), own = null, run = 0, busy = false, seq = 0;
  if (!BGS.some(b => b.id === bg)) bg = '6';
  const cache = new Map();

  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const free = (c) => { c.width = c.height = 0; }; // el iPhone tarda en soltar la memoria si no
  function load(src) {
    return new Promise((ok, ko) => {
      const i = new Image(), url = typeof src === 'string' ? src : URL.createObjectURL(src), end = () => { if (url !== src) URL.revokeObjectURL(url); };
      i.onload = () => { end(); ok(i); }; i.onerror = () => { end(); ko(new Error('No se ha podido abrir la foto')); }; i.src = url;
    });
  }
  const toBlob = (c, type, q) => new Promise((ok, ko) => c.toBlob(b => (b ? ok(b) : ko(new Error('No se ha podido crear la foto'))), type, q));
  const bgImage = () => {
    if (bg === 'own') return Promise.resolve(own);
    if (!cache.has(bg)) cache.set(bg, load(`fondo-${bg}.jpg`).catch(e => { cache.delete(bg); throw e; }));
    return cache.get(bg);
  };

  // ---------- dibujo ----------
  // rot = cuartos de vuelta a la derecha. w y h son los de la foto sin girar.
  function garment(img, w, h, rot = 0) {
    const c = rot % 2 ? canvas(h, w) : canvas(w, h), x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2);
    const [a, b] = rot % 2 ? [c.height, c.width] : [c.width, c.height]; x.drawImage(img, -a / 2, -b / 2, a, b); return c;
  }
  // Los trazos van en proporción a la foto: sirven igual en pequeño que en grande.
  function paintStrokes(x, W, H, strokes, erase, restore) {
    x.lineCap = x.lineJoin = 'round';
    for (const s of strokes) {
      x.globalCompositeOperation = s.erase ? erase : restore;
      if (s.zone) { const z = zoneCanvas(s.zone), q = s.zone.q, [a, b] = q % 2 ? [H, W] : [W, H]; x.save(); x.translate(W / 2, H / 2); x.rotate(q * Math.PI / 2); x.drawImage(z, s.zone.x * a - a / 2, s.zone.y * b - b / 2, s.zone.w * a, s.zone.h * b); x.restore(); free(z); continue; }
      x.lineWidth = s.r * 2 * W; x.beginPath(); s.p.forEach(([a, b], i) => (i ? x.lineTo(a * W, b * H) : x.moveTo(a * W, b * H)));
      if (s.p.length === 1) x.lineTo(s.p[0][0] * W + .01, s.p[0][1] * H);
      x.stroke();
    }
  }
  // orig = foto sin recortar: lo «recuperado» que no esté en el recorte sale de ella.
  function masked(src, strokes, orig) {
    if (!strokes.length) return src;
    const W = src.width, H = src.height, m = canvas(W, H), x = m.getContext('2d'); x.fillRect(0, 0, W, H); paintStrokes(x, W, H, strokes, 'destination-out', 'source-over');
    const o = canvas(W, H), y = o.getContext('2d'); y.drawImage(src, 0, 0); y.globalCompositeOperation = 'destination-in'; y.drawImage(m, 0, 0);
    if (orig && strokes.some(s => !s.erase)) {
      x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, W, H); paintStrokes(x, W, H, strokes, 'destination-out', 'source-over');
      x.globalCompositeOperation = 'source-in'; x.drawImage(orig, 0, 0, W, H); y.globalCompositeOperation = 'destination-over'; y.drawImage(m, 0, 0);
    }
    free(m); return o;
  }
  function zoneCanvas(z) { const c = canvas(z.cw, z.ch), x = c.getContext('2d'), d = x.createImageData(z.cw, z.ch); for (let i = 0; i < z.cw * z.ch; i++) if (z.bits[i >> 3] & (1 << (i & 7))) d.data[i * 4 + 3] = 255; x.putImageData(d, 0, 0); return c; }

  // ---------- zona: borrar de un toque lo que se parece a lo tocado ----------
  function colours(c) { // color medio de cada punto con sus vecinos: quita el grano de la alfombra
    const W = c.width, H = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, R = Math.max(2, Math.round(Math.max(W, H) / 280)), out = [0, 1, 2].map(() => new Float32Array(W * H)), al = new Uint8Array(W * H);
    const S = [0, 1, 2, 3].map(() => new Float64Array((W + 1) * (H + 1))), N = W + 1;
    for (let y = 0; y < H; y++) { const a = [0, 0, 0, 0]; for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, k = d[i + 3]; al[y * W + x] = k; a[0] += d[i] * k; a[1] += d[i + 1] * k; a[2] += d[i + 2] * k; a[3] += k; for (let j = 0; j < 4; j++) S[j][(y + 1) * N + x + 1] = S[j][y * N + x + 1] + a[j]; } }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1), sum = (t) => t[y1 * N + x1] - t[y0 * N + x1] - t[y1 * N + x0] + t[y0 * N + x0], k = sum(S[3]) || 1; for (let j = 0; j < 3; j++) out[j][y * W + x] = sum(S[j]) / k; }
    return { W, H, out, al };
  }
  function zone({ W, H, out: [r, g, b], al }, fx, fy, tol) {
    const sx = Math.min(W - 1, Math.max(0, fx * W | 0)), sy = Math.min(H - 1, Math.max(0, fy * H | 0)), at = sy * W + sx; if (al[at] < 40) return null;
    const m = new Uint8Array(W * H), line = [at], R = r[at], G = g[at], B = b[at], ref = [R, G, B].map(v => { const f = new Float32Array(W * H); f[at] = v; return f; }); m[at] = 1;
    const far = (j, a, c, d) => { const dr = r[j] - a, dg = g[j] - c, db = b[j] - d, l = (dr + dg + db) / 3; return Math.hypot(l, Math.hypot(dr - l, dg - l, db - l) * 2.2); }; // el brillo cambia con la luz; el tono, menos
    // Cada punto se compara con sus vecinos (sigue los cambios suaves de luz y para en los bordes) y con lo tocado.
    for (let h = 0; h < line.length; h++) {
      const i = line[h], x = i % W;
      for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= W * H || m[j] || al[j] < 20) continue;
        if (far(j, ref[0][i], ref[1][i], ref[2][i]) < tol * .6 && far(j, R, G, B) < tol * 1.8) { m[j] = 1; line.push(j); ref[0][j] = ref[0][i] * .94 + r[j] * .06; ref[1][j] = ref[1][i] * .94 + g[j] * .06; ref[2][j] = ref[2][i] * .94 + b[j] * .06; }
      }
    }
    const n = line.length; let all = 0; for (let i = 0; i < al.length; i++) if (al[i] > 127) all++;
    if (n > all * .3) return tol > 7 ? zone({ W, H, out: [r, g, b], al }, fx, fy, tol * .75) : null; // se ha metido en la prenda: más fino, o nada
    return region(m, W, H, al, n, all);
  }
  // Deja la zona limpia y la guarda como un trazo más.
  function region(m, W, H, al, n, all) {
    // motas que han quedado dentro
    const seen = m.slice();
    for (let i = 0; i < W * H; i++) { if (seen[i]) continue; const comp = [i]; seen[i] = 1; let edge = false; for (let k = 0; k < comp.length; k++) { const q = comp[k], x = q % W; if (!x || x === W - 1 || q < W || q >= W * (H - 1)) edge = true; for (const j of [x ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (j >= 0 && j < W * H && !seen[j]) { seen[j] = 1; comp.push(j); } } if (!edge && comp.length < n * .04) for (const q of comp) m[q] = 1; }
    // un poco más ancha, para no dejar un ribete
    let cur = m; const grow = Math.max(2, Math.round(Math.max(W, H) / 300));
    for (let t = 0; t < grow; t++) { const o = cur.slice(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!cur[i] && ((x && cur[i - 1]) || (x < W - 1 && cur[i + 1]) || (y && cur[i - W]) || (y < H - 1 && cur[i + W]))) o[i] = 1; } cur = o; }
    // restos sueltos pegados a lo borrado: fuera también
    const left = new Uint8Array(W * H); for (let i = 0; i < left.length; i++) left[i] = al[i] > 110 && !cur[i] ? 1 : 0;
    for (let i = 0; i < left.length; i++) {
      if (!left[i]) continue; const c = [i]; left[i] = 0; let near = false;
      for (let k = 0; k < c.length; k++) { const p = c[k], x = p % W; for (const j of [x ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) { if (j < 0 || j >= left.length) continue; if (cur[j] === 1) near = true; if (left[j]) { left[j] = 0; c.push(j); } } }
      if (near && c.length < Math.min(n * .5, all * .02)) for (const p of c) { const x = p % W, y = p / W | 0; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && !cur[(y + dy) * W + x + dx]) cur[(y + dy) * W + x + dx] = 2; }
    }
    let x0 = W, y0 = H, x1 = 0, y1 = 0; for (let i = 0; i < W * H; i++) if (cur[i]) { const x = i % W, y = i / W | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, bits = new Uint8Array(Math.ceil(cw * ch / 8)); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (cur[(y + y0) * W + x + x0]) { const i = y * cw + x; bits[i >> 3] |= 1 << (i & 7); }
    return { erase: true, zone: { bits, cw, ch, x: x0 / W, y: y0 / H, w: cw / W, h: ch / H, q: 0 } };
  }
  // ---------- automático: con la foto original ----------
  // La alfombra de fuera "entra" en el recorte mientras no cruce un borde. Lo que entre solo se borra si acaba en un borde marcado.
  const TOL = 9, EDGE = .34;
  function leftovers(cut, orig) { // dos canvas del mismo tamaño
    const { W, H, out: [r, g, b] } = colours(orig), N = W * H, d = cut.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, al = new Uint8Array(N); let all = 0;
    for (let i = 0; i < N; i++) { al[i] = d[i * 4 + 3]; if (al[i] > 127) all++; }
    const M = W + 1, S = [0, 1, 2, 3].map(() => new Float64Array(M * (H + 1)));
    for (let y = 0; y < H; y++) { const t = [0, 0, 0, 0]; for (let x = 0; x < W; x++) { const i = y * W + x; if (al[i] < 8) { t[0] += r[i]; t[1] += g[i]; t[2] += b[i]; t[3]++; } for (let j = 0; j < 4; j++) S[j][(y + 1) * M + x + 1] = S[j][y * M + x + 1] + t[j]; } }
    const rug = (i, R) => { const x = i % W, y = i / W | 0, x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1), v = S.map(t => t[y1 * M + x1] - t[y0 * M + x1] - t[y1 * M + x0] + t[y0 * M + x0]); return v[3] > 200 ? [v[0] / v[3], v[1] / v[3], v[2] / v[3]] : null; };
    const far = (j, a, c, e) => { const dr = r[j] - a, dg = g[j] - c, db = b[j] - e, l = (dr + dg + db) / 3; return Math.hypot(l, Math.hypot(dr - l, dg - l, db - l) * 2.2); };
    const m = new Uint8Array(N), from = new Int32Array(N), f = [0, 1, 2].map(() => new Float32Array(N)), q = [], around = (i) => { const x = i % W; return [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W < N ? i + W : -1]; };
    for (let i = 0; i < N; i++) if (al[i] < 8) { m[i] = 2; if (around(i).some(j => j >= 0 && al[j] >= 8)) { q.push(i); from[i] = i; f[0][i] = r[i]; f[1][i] = g[i]; f[2][i] = b[i]; } }
    for (let h = 0; h < q.length; h++) { const i = q[h], o = from[i]; for (const j of around(i)) {
      if (j < 0 || m[j] || far(j, f[0][i], f[1][i], f[2][i]) >= TOL * .6) continue;
      if (far(j, r[o], g[o], b[o]) >= TOL * 1.5) { const L = rug(j, 40) || rug(j, 90) || rug(j, 250); if (!L || far(j, ...L) >= TOL * 3.2) continue; }
      m[j] = 1; from[j] = o; q.push(j); f[0][j] = f[0][i] * .94 + r[j] * .06; f[1][j] = f[1][i] * .94 + g[j] * .06; f[2][j] = f[2][i] * .94 + b[j] * .06;
    } }
    const keep = new Uint8Array(N), seen = new Uint8Array(N); let n = 0;
    for (let a = 0; a < N; a++) {
      if (m[a] !== 1 || seen[a]) continue; const k = [a]; seen[a] = 1;
      for (let h = 0; h < k.length; h++) for (const j of around(k[h])) if (j >= 0 && m[j] === 1 && !seen[j]) { seen[j] = 1; k.push(j); }
      const safe = (i) => { const x = i % W; return x > 7 && x < W - 8 && i >= 8 * W && i < N - 8 * W; };
      const core = k.filter(i => al[i] > 200 && safe(i) && m[i - 4] && m[i + 4] && m[i - 4 * W] && m[i + 4 * W]); // sin el ribete fino
      if (core.length < 60 || k.length > all * .12) continue;
      let e = 0, t = 0; for (const i of k) if (safe(i)) for (const o of [-1, 1, -W, W]) if (!m[i + o] && !m[i + o * 6]) { t++; const j = i + o * 6; if (Math.hypot(r[j] - r[i], g[j] - g[i], b[j] - b[i]) > 28) e++; }
      if (!t || e / t < EDGE) continue;
      for (const i of core) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const j = i + y * W + x; if (m[j] === 1 && !keep[j]) { keep[j] = 1; n++; } }
    }
    return n ? { ...region(keep, W, H, al, n, all), auto: true } : null;
  }
  async function clean(it, img) {
    const o = await load(it.orig), [w, h] = size(img, 900), cut = garment(img, w, h, it.rot), full = canvas(cut.width, cut.height); full.getContext('2d').drawImage(o, 0, 0, full.width, full.height);
    const s = leftovers(cut, full); free(cut); free(full); if (s) it.strokes.unshift(s); it.auto = !!s;
  }
  // Huella pequeña de cada foto, para saber qué original va con qué recorte.
  async function sign(it) {
    const img = await load(it.file); it.cut = hasCut(img);
    if (it.rot === null) it.rot = it.cut && img.naturalWidth > img.naturalHeight ? 1 : 0; // el atajo guarda tumbadas las fotos hechas en vertical
    const k = 40 / Math.max(img.naturalWidth, img.naturalHeight), g = garment(img, img.naturalWidth * k, img.naturalHeight * k, it.rot), c = canvas(40, 40), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(g, 0, 0, 40, 40);
    it.ratio = g.width / g.height; it.sig = x.getImageData(0, 0, 40, 40).data; free(g); free(c);
  }
  function match(a, b) { // a recorte, b original
    if (Math.abs(a.ratio / b.ratio - 1) > .06) return 99; let d = 0, n = 0;
    for (let i = 0; i < a.sig.length; i += 4) if (a.sig[i + 3] > 250) { d += Math.abs(a.sig[i] - b.sig[i]) + Math.abs(a.sig[i + 1] - b.sig[i + 1]) + Math.abs(a.sig[i + 2] - b.sig[i + 2]); n += 3; }
    return n > 60 ? d / n : 99;
  }
  function pair() {
    const cuts = items.filter(i => i.sig && i.cut && !i.orig), full = items.filter(i => i.sig && !i.cut), all = [];
    for (const a of cuts) for (const b of full) { const d = match(a, b); if (d < 12) all.push([d, a, b]); }
    all.sort((x, y) => x[0] - y[0]);
    for (const [, a, b] of all) {
      if (a.orig || !items.includes(b)) continue;
      a.orig = b.file; a.dirty = true; a.state = 'wait'; a.saved = false;
      if (b.url) URL.revokeObjectURL(b.url); items = items.filter(i => i !== b); document.getElementById('ph-' + b.id)?.remove();
    }
  }
  function backdrop(x, W, H, img) {
    const iw = img.naturalWidth, ih = img.naturalHeight, turn = (W > H) !== (iw > ih), w = turn ? ih : iw, h = turn ? iw : ih, k = Math.max(W / w, H / h);
    x.save(); x.translate(W / 2, H / 2); if (turn) x.rotate(Math.PI / 2); x.drawImage(img, -iw * k / 2, -ih * k / 2, iw * k, ih * k); x.restore();
    const g = x.createRadialGradient(W * .45, H * .35, 0, W * .45, H * .35, Math.max(W, H) * .8);
    g.addColorStop(0, 'rgba(255,255,255,.16)'); g.addColorStop(.5, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.24)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  function compose(c, back, cut, shadow = true) {
    const W = c.width, H = c.height, x = c.getContext('2d'), k = Math.max(W, H) / 1000;
    backdrop(x, W, H, back);
    if (shadow) for (const [a, blur, dy] of [[.45, 26, 14], [.45, 7, 4]]) { x.shadowColor = `rgba(0,0,0,${a})`; x.shadowBlur = blur * k; x.shadowOffsetY = dy * k; x.drawImage(cut, 0, 0); }
    x.shadowColor = 'transparent'; x.drawImage(cut, 0, 0);
  }
  const size = (img, side) => { const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)); return [img.naturalWidth * k, img.naturalHeight * k]; };
  function hasCut(img) {
    const c = canvas(64, 64), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] < 128) n++;
    return n > 20;
  }
  async function make(it) {
    const back = await bgImage(), img = await load(it.file);
    if (!hasCut(img)) { it.state = 'plain'; const [w, h] = size(img, 320), t = canvas(w, h); t.getContext('2d').drawImage(img, 0, 0, t.width, t.height); it.thumb = await toBlob(t, 'image/jpeg', .8); free(t); return; }
    if (it.dirty) { it.dirty = false; await clean(it, img).catch(() => {}); }
    const [w, h] = size(img, SIDE), orig = it.orig && it.strokes.some(s => !s.erase) ? await load(it.orig) : null, g = garment(img, w, h, it.rot), cut = masked(g, it.strokes, orig), c = canvas(g.width, g.height);
    it.w = g.width; it.h = g.height; compose(c, back, cut);
    it.out = await toBlob(c, 'image/jpeg', .9);
    const k = 320 / Math.max(c.width, c.height), t = canvas(c.width * k, c.height * k); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    it.thumb = await toBlob(t, 'image/jpeg', .82); it.state = 'ok';
    [g, cut, c, t].forEach(free);
  }

  // ---------- lista ----------
  const ready = () => items.filter(i => i.state === 'ok'), left = () => { const r = ready(), n = r.filter(i => !i.saved); return n.length ? n : r; }, // si ya están todas, deja repetir
    plural = (n) => `${n} foto${n === 1 ? '' : 's'}`;
  function tile(it) {
    let el = document.getElementById('ph-' + it.id);
    if (!el) { el = document.createElement('div'); el.id = 'ph-' + it.id; el.className = 'ph'; $('ph-list').append(el); }
    el.innerHTML = ''; el.classList.toggle('wait', it.state === 'wait');
    if (it.url) URL.revokeObjectURL(it.url); it.url = '';
    const n = items.indexOf(it) + 1;
    if (it.thumb) { const i = new Image(); it.url = URL.createObjectURL(it.thumb); i.src = it.url; i.alt = `Foto ${n}`; el.append(i); }
    const note = { wait: it.thumb ? '' : 'En espera', plain: 'Sin recortar', bad: 'No se abre' }[it.state];
    if (it.state === 'ok' && it.auto && it.strokes.some(s => s.auto)) el.insertAdjacentHTML('beforeend', '<span class="ph-note">Limpiada</span>');
    if (note) el.insertAdjacentHTML('beforeend', `<span class="ph-note">${note}</span>`);
    const btn = (cls, text, label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = text; b.setAttribute('aria-label', label); b.onclick = fn; el.append(b); };
    if (it.state === 'ok') btn('ph-turn', '↻', `Girar la foto ${n}`, () => turn(it));
    if (it.state === 'ok') btn('ph-edit', 'Retocar', `Retocar la foto ${n}`, () => edit(it));
    btn('ph-x', '✕', `Quitar la foto ${n}`, () => { if (it.url) URL.revokeObjectURL(it.url); items = items.filter(x => x !== it); el.remove(); paint(); });
  }
  function turn(it) {
    it.strokes = it.strokes.map(s => (s.zone ? { erase: s.erase, auto: s.auto, zone: { ...s.zone, q: (s.zone.q + 1) % 4 } } : { erase: s.erase, r: s.r * it.w / it.h, p: s.p.map(([a, b]) => [1 - b, a]) }));
    it.rot = (it.rot + 1) % 4; it.orig = null; it.state = 'wait'; it.saved = false; tile(it); work();
  }
  function paint() {
    const ok = ready().length, wait = items.filter(i => i.state === 'wait').length, plain = items.filter(i => i.state === 'plain').length;
    show('ph-result', items.length > 0);
    $('ph-count').textContent = wait ? `${items.length - wait} de ${items.length}` : ok && ready().every(i => i.saved) ? 'Todas guardadas ✓' : plural(items.length);
    show('ph-plain', plain > 0); $('ph-plain').textContent = `${plural(plain)} con su fondo original: no se guarda${plain === 1 ? '' : 'n'}. Falta${plain === 1 ? '' : 'n'} su${plain === 1 ? '' : 's'} recorte${plain === 1 ? '' : 's'} del atajo.`;
    const n = left().length;
    $('ph-save').disabled = !ok || wait > 0;
    $('ph-save').textContent = wait ? 'Preparando las fotos…' : n <= BATCH ? `Guardar ${plural(n)}` : `Guardar ${BATCH} fotos (quedan ${n})`;
    document.querySelectorAll('#ph-bgs button').forEach(x => x.setAttribute('aria-pressed', x.dataset.bg === bg));
  }
  async function work() {
    const me = ++run; busy = true; paint();
    for (const it of [...items]) { if (me !== run) return; if (it.sig || it.state === 'bad' || !items.includes(it)) continue; try { await sign(it); } catch { it.state = 'bad'; tile(it); } }
    if (me !== run) return; pair(); paint();
    for (const it of [...items]) {
      if (me !== run) return;
      if (it.state !== 'wait' || !items.includes(it)) continue;
      try { await make(it); } catch { it.state = 'bad'; }
      if (me !== run) { if (items.includes(it)) it.state = 'wait'; return; } // ha cambiado el fondo a medias
      if (items.includes(it)) { tile(it); paint(); }
      await new Promise(r => setTimeout(r, 0));
    }
    busy = false; paint();
  }
  function redo() { items.forEach(i => { if (i.state === 'ok') { i.state = 'wait'; i.saved = false; } }); items.forEach(i => { if (i.state === 'wait') tile(i); }); work(); }

  $('ph-add').onclick = () => $('ph-files').click();
  $('ph-files').onchange = () => {
    const files = [...$('ph-files').files]; $('ph-files').value = ''; error('');
    const fit = files.slice(0, Math.max(0, MAX - items.length));
    if (fit.length < files.length) error(`Caben ${MAX} fotos de una vez. Guarda estas y sigue con las demás.`);
    for (const file of fit) { const it = { id: ++seq, file, state: 'wait', strokes: [], rot: null, orig: null, sig: null, thumb: null, out: null, url: '' }; items.push(it); tile(it); }
    if (fit.length) work();
  };
  $('ph-clear').onclick = () => {
    if (!confirm('¿Vaciar la lista? Las fotos de tu carrete no se tocan.')) return;
    run++; busy = false; items.forEach(i => { if (i.url) URL.revokeObjectURL(i.url); }); items = []; $('ph-list').innerHTML = ''; paint();
  };
  $('ph-bgs').innerHTML = BGS.map(b => `<button type="button" data-bg="${b.id}"><img src="fondo-${b.id}.jpg" alt="" loading="lazy"><span>${b.name}</span></button>`).join('') + '<button type="button" data-bg="own"><span class="ph-own">+</span><span>Uno mío</span></button>';
  $('ph-bgs').querySelectorAll('button').forEach(b => { b.onclick = () => {
    if (b.dataset.bg === 'own') return $('ph-own-file').click();
    if (bg === b.dataset.bg) return; bg = b.dataset.bg; store.set('fondo', bg); redo();
  }; });
  $('ph-own-file').onchange = async () => {
    const f = $('ph-own-file').files[0]; $('ph-own-file').value = ''; if (!f) return;
    try { own = await load(f); bg = 'own'; const s = $('ph-bgs').querySelector('.ph-own'), c = canvas(160, 160), k = Math.max(160 / own.naturalWidth, 160 / own.naturalHeight); c.getContext('2d').drawImage(own, (160 - own.naturalWidth * k) / 2, (160 - own.naturalHeight * k) / 2, own.naturalWidth * k, own.naturalHeight * k); s.textContent = ''; s.style.backgroundImage = `url(${c.toDataURL('image/jpeg', .8)})`; error(''); redo(); } catch (e) { error(e.message); }
  };

  // ---------- guardar ----------
  $('ph-save').onclick = async () => {
    const part = left().slice(0, BATCH);
    const files = part.map((it) => new File([it.out], `vintboss-${String(items.indexOf(it) + 1).padStart(3, '0')}.jpg`, { type: 'image/jpeg' }));
    try {
      if (navigator.canShare && navigator.canShare({ files })) await navigator.share({ files });
      else for (const f of files) { const l = document.createElement('a'), u = URL.createObjectURL(f); l.href = u; l.download = f.name; l.click(); setTimeout(() => URL.revokeObjectURL(u), 30000); await new Promise(r => setTimeout(r, 250)); }
      part.forEach(i => { i.saved = true; }); error(''); paint();
    } catch (e) { if (e.name !== 'AbortError') error('No se han podido guardar las fotos. Prueba otra vez.'); }
  };

  // ---------- retocar ----------
  let ed = null;
  async function edit(it) {
    try {
      const [img, back] = await Promise.all([load(it.file), bgImage()]), [w, h] = size(img, 1100);
      ed = { it, back, src: garment(img, w, h, it.rot), orig: it.orig && await load(it.orig), origFile: it.orig, strokes: [...it.strokes], tool: 'zone', z: 1, x: 0, y: 0, pts: new Map(), cur: null, pinch: null };
      const c = $('ph-canvas'); c.width = ed.src.width; c.height = ed.src.height;
      mode('zone'); draw(); view(); $('ph-dialog').showModal();
    } catch (e) { error(e.message); }
  }
  function draw(quick) {
    const s = ed.cur ? [...ed.strokes, ed.cur] : ed.strokes, cut = masked(ed.src, s, ed.orig);
    if (!quick) ed.col = null;
    compose($('ph-canvas'), ed.back, cut, !quick); if (cut !== ed.src) free(cut);
    $('ph-undo').disabled = !ed.strokes.length;
  }
  let frame = 0; const soon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (ed) draw(true); }); };
  function view() { $('ph-canvas').style.transform = `translate(${ed.x}px,${ed.y}px) scale(${ed.z})`; }
  const TOOLS = { zone: 'Toca la alfombra que sobra y se borra entera. Si borra de más, pulsa Deshacer y baja el alcance.', erase: 'Pasa el dedo para borrar. Con dos dedos acercas la foto.', restore: 'Pasa el dedo para recuperar lo borrado.' };
  function mode(t) {
    ed.tool = t; for (const k in TOOLS) $('ph-' + k).setAttribute('aria-pressed', k === t);
    hint(TOOLS[t]); $('ph-size-name').textContent = t === 'zone' ? 'Alcance' : 'Grosor';
    show('ph-size', t !== 'zone'); show('ph-reach', t === 'zone'); show('ph-orig', t === 'restore' && !ed.orig);
  }
  const hint = (t) => { $('ph-hint').textContent = t; };
  for (const k in TOOLS) $('ph-' + k).onclick = () => mode(k);
  function tap(p) {
    if (!ed.col) { const c = masked(ed.src, ed.strokes, ed.orig); ed.col = colours(c); if (c !== ed.src) free(c); }
    const s = zone(ed.col, p[0], p[1], +$('ph-reach').value);
    if (s) { ed.strokes.push(s); draw(); hint(TOOLS.zone); } else hint('Ahí no distingo la alfombra de la prenda. Usa Borrar con el dedo.');
  }
  // La original tiene que ser la misma foto: mismo encuadre y mismos colores donde hay prenda.
  function same(src, img) {
    const W = img.naturalWidth, H = img.naturalHeight; if (Math.abs(W / H / (src.width / src.height) - 1) > .03) return false;
    const px = (i) => { const c = canvas(48, 48), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0, 48, 48); return x.getImageData(0, 0, 48, 48).data; }, a = px(src), b = px(img);
    let d = 0, n = 0; for (let i = 0; i < a.length; i += 4) if (a[i + 3] > 250) { d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; } return n > 0 && d / n < 14;
  }
  $('ph-orig').onclick = () => $('ph-orig-file').click();
  $('ph-orig-file').onchange = async () => {
    const f = $('ph-orig-file').files[0], e = ed; $('ph-orig-file').value = ''; if (!f || !e) return;
    try { const img = await load(f); if (ed !== e) return; if (!same(e.src, img)) return hint('Esa no es la misma foto. Elige la original de esta prenda, sin recortar.'); e.orig = img; e.origFile = f; mode('restore'); hint('Listo. Pasa el dedo por donde falta prenda.'); draw(); } catch (x) { hint(x.message); }
  };
  $('ph-undo').onclick = () => { ed.strokes.pop(); draw(); };
  const at = (e) => { const r = $('ph-canvas').getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const two = () => { const [a, b] = [...ed.pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };
  const stage = $('ph-stage');
  stage.addEventListener('pointerdown', e => {
    if (!ed || ed.pts.size > 1) return; e.preventDefault(); stage.setPointerCapture(e.pointerId); ed.pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (ed.pts.size === 2) { cancelAnimationFrame(frame); frame = 0; ed.cur = null; ed.tap = null; ed.pinch = { ...two(), z: ed.z, ox: ed.x, oy: ed.y }; draw(); return; } // dos dedos: acercar
    if (ed.tool === 'zone') { ed.tap = at(e); return; }
    const r = $('ph-canvas').getBoundingClientRect(); ed.cur = { erase: ed.tool === 'erase', r: +$('ph-size').value / r.width, p: [at(e)] }; soon();
  });
  stage.addEventListener('pointermove', e => {
    if (!ed || !ed.pts.has(e.pointerId)) return; ed.pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (ed.pinch && ed.pts.size === 2) {
      const n = two(), q = ed.pinch, s = stage.getBoundingClientRect(), z = Math.min(6, Math.max(1, q.z * n.d / q.d)), px = q.x - s.left, py = q.y - s.top;
      ed.x = n.x - s.left - (px - q.ox) * z / q.z; ed.y = n.y - s.top - (py - q.oy) * z / q.z; ed.z = z; if (z === 1) ed.x = ed.y = 0; view();
    } else if (ed.cur) { ed.cur.p.push(at(e)); soon(); }
  });
  const up = (e) => {
    if (!ed || !ed.pts.delete(e.pointerId)) return;
    if (ed.pinch) { if (!ed.pts.size) ed.pinch = null; return; }
    if (ed.tap) { const p = ed.tap; ed.tap = null; if (e.type === 'pointerup') tap(p); return; }
    if (ed.cur) { if (e.type === 'pointerup') ed.strokes.push(ed.cur); ed.cur = null; cancelAnimationFrame(frame); frame = 0; draw(); }
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  const close = () => { $('ph-dialog').close(); };
  $('ph-dialog').addEventListener('close', () => { if (ed) free(ed.src); ed = null; });
  $('ph-cancel').onclick = close;
  $('ph-done').onclick = () => { const it = ed.it; it.strokes = ed.strokes; it.orig = ed.origFile; it.state = 'wait'; it.saved = false; close(); tile(it); work(); };

  paint();
  window.Fotos = { colours, zone, leftovers, garment, masked, compose, get busy() { return busy; }, get pending() { return items.length > 0; }, get items() { return items; } };
})();
