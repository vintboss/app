// Recorta etiquetas de envío de Vinted a páginas de 100×150 mm en vertical.
// Funciona en el navegador con pdf.js (análisis) y pdf-lib (composición).
// Expone window.LabelCrop = { analyze, buildPdf }.
(function () {
  const MM = 72 / 25.4;
  const W = 100 * MM, H = 150 * MM;
  const MARGIN = 2 * MM;

  function bboxOfCoords(ops, coords, OPS) {
    let i = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    for (const op of ops) {
      if (op === OPS.rectangle) {
        const [x, y, w, h] = coords.slice(i, i + 4); i += 4;
        add(x, y); add(x + w, y + h);
      } else if (op === OPS.moveTo || op === OPS.lineTo) {
        add(coords[i], coords[i + 1]); i += 2;
      } else if (op === OPS.curveTo) {
        for (let k = 0; k < 6; k += 2) add(coords[i + k], coords[i + k + 1]); i += 6;
      } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
        for (let k = 0; k < 4; k += 2) add(coords[i + k], coords[i + k + 1]); i += 4;
      }
    }
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  }

  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
  function applyRect(m, r) {
    const pts = [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]]
      .map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const area = r => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);

  // 1) Marco sólido grande (Mondial Relay, Vinted Go): rectángulo trazado, no discontinuo.
  async function findFrame(page, pdfjsLib) {
    const OPS = pdfjsLib.OPS;
    const [vx0, vy0, vx1, vy1] = page.view;
    const pageArea = (vx1 - vx0) * (vy1 - vy0);
    const list = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0], dashed = false;
    const stack = [];
    let pending = [];
    const strokeOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke,
      OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const endOps = new Set([OPS.fill, OPS.eoFill, OPS.endPath]);
    const frames = [];
    for (let k = 0; k < list.fnArray.length; k++) {
      const fn = list.fnArray[k], args = list.argsArray[k];
      if (fn === OPS.save) stack.push([ctm, dashed]);
      else if (fn === OPS.restore) { if (stack.length) [ctm, dashed] = stack.pop(); }
      else if (fn === OPS.transform) ctm = mul(args, ctm);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push([ctm, dashed]); if (args && args[0]) ctm = mul(args[0], ctm); }
      else if (fn === OPS.paintFormXObjectEnd) { if (stack.length) [ctm, dashed] = stack.pop(); }
      else if (fn === OPS.setDash) dashed = Array.isArray(args[0]) && args[0].some(v => v > 0);
      else if (fn === OPS.constructPath) {
        const b = bboxOfCoords(args[0], args[1], OPS);
        if (b) pending.push(applyRect(ctm, b));
      } else if (strokeOps.has(fn)) {
        if (!dashed) for (const r of pending) if (area(r) > 0.12 * pageArea) frames.push(r);
        pending = [];
      } else if (endOps.has(fn)) pending = [];
    }
    if (!frames.length) return null;
    const r = frames.reduce((a, b) => (area(b) > area(a) ? b : a));
    return [r[0] - 1.5, r[1] - 1.5, r[2] + 1.5, r[3] + 1.5];
  }

  // 2) Si no hay marco: caja de todo lo que no es blanco.
  async function inkBox(page) {
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
      const row = y * width * 4;
      for (let x = 0; x < width; x++) {
        const i = row + x * 4;
        if (Math.min(data[i], data[i + 1], data[i + 2]) < 200) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    canvas.width = canvas.height = 0;
    if (x1 < 0) return page.view.slice();
    const [ax, ay] = viewport.convertToPdfPoint(x0, y0);
    const [bx, by] = viewport.convertToPdfPoint(x1 + 1, y1 + 1);
    const [vx0, vy0, vx1, vy1] = page.view;
    return [Math.max(vx0, Math.min(ax, bx) - 4), Math.max(vy0, Math.min(ay, by) - 4),
            Math.min(vx1, Math.max(ax, bx) + 4), Math.min(vy1, Math.max(ay, by) + 4)];
  }

  // Dirección dominante del texto dentro del recorte (en coordenadas PDF, y hacia arriba).
  async function textDir(page, clip) {
    const tc = await page.getTextContent();
    const votes = new Map();
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const [a, b, , , e, f] = it.transform;
      if (e < clip[0] - 2 || e > clip[2] + 2 || f < clip[1] - 2 || f > clip[3] + 2) continue;
      const n = Math.hypot(a, b) || 1;
      const key = `${Math.round(a / n)},${Math.round(b / n)}`;
      votes.set(key, (votes.get(key) || 0) + it.str.length);
    }
    let best = '1,0', bv = -1;
    for (const [k, v] of votes) if (v > bv) { best = k; bv = v; }
    return best;
  }

  // Devuelve { clip:[x0,y0,x1,y1], rotate: 0 | 90 | -90 } por página (rotate en grados, positivo = antihorario).
  async function analyze(pdfjsDoc, pdfjsLib) {
    const out = [];
    for (let p = 1; p <= pdfjsDoc.numPages; p++) {
      const page = await pdfjsDoc.getPage(p);
      if (page.rotate) console.warn('Página con /Rotate', page.rotate);
      const clip = (await findFrame(page, pdfjsLib)) || (await inkBox(page));
      let rotate = 0;
      const w = clip[2] - clip[0], h = clip[3] - clip[1];
      if (w > h * 1.05) {
        const d = await textDir(page, clip);
        // Texto que baja (0,-1): girar antihorario. Texto que sube (0,1): girar horario.
        rotate = d === '0,1' ? -90 : 90;
      }
      out.push({ page: p - 1, clip, rotate });
    }
    return out;
  }

  // items: [{ bytes:Uint8Array, layout:[{page, clip, rotate}] }] → Uint8Array del PDF final.
  async function buildPdf(items, PDFLib) {
    const out = await PDFLib.PDFDocument.create();
    for (const it of items) {
      const src = await PDFLib.PDFDocument.load(it.bytes, { ignoreEncryption: true });
      for (const L of it.layout) {
        const [x0, y0, x1, y1] = L.clip;
        const emb = await out.embedPage(src.getPage(L.page), { left: x0, bottom: y0, right: x1, top: y1 });
        const w = x1 - x0, h = y1 - y0;
        const rot = L.rotate;
        const cw = rot ? h : w, ch = rot ? w : h;
        const s = Math.min((W - 2 * MARGIN) / cw, (H - 2 * MARGIN) / ch);
        const tw = cw * s, th = ch * s, tx = (W - tw) / 2, ty = (H - th) / 2;
        const page = out.addPage([W, H]);
        let x = tx, y = ty;
        if (rot === 90) { x = tx + tw; y = ty; }
        else if (rot === -90) { x = tx; y = ty + th; }
        page.drawPage(emb, { x, y, width: w * s, height: h * s, rotate: PDFLib.degrees(rot) });
      }
    }
    return out.save();
  }

  window.LabelCrop = { analyze, buildPdf, W, H };
})();
